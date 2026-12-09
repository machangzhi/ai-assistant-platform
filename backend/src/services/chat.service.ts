/**
 * AI 对话业务服务
 * ------------------------------------------------------------
 * 负责把"模型调用"与"业务编排"组合起来：
 * - chatWithAI：一次性回答（自动附加系统提示词）；
 * - chatWithAIStream：流式回答（自动附加系统提示词）；
 * - chatWithConversation：按会话持久化的流式回答，
 *   负责保存用户消息、读取历史上下文、流式生成并最终落库 AI 回答；
 * - chatWithConversationLangChain：使用 LangChain 和 MySQL 历史完成非流式多轮对话；
 * - chatWithConversationLangChainStream：LangChain 版的持久化流式对话，
 *   与前端当前使用的 /api/langchain/conversations/:id/chat/stream 接口对应。
 *
 * 分层说明：本层不应直接写 HTTP 细节（res/req），只处理业务数据。
 */

import { callDeepSeek, streamDeepSeek } from '../ai/models/deepseek.js'
import * as messageService from './message.service.js'
// LangChain 版模型调用：负责把历史记录转换成消息对象，并提供非流式/流式两种生成方式
import {
  chatWithHistory,
  streamAgentWithHistory,
  executeToolAndGetAnswer,
  type AgentToolTrace,
} from '../ai/models/langchain.js'
import * as messageToolTraceService from './messageToolTrace.service.js'
// 历史消息按 Token 预算裁剪工具：避免旧对话把上下文撑爆模型窗口
// 注意：Node ESM 下相对导入必须带 .js 后缀，否则运行时报 ERR_MODULE_NOT_FOUND
import { trimMessagesByTokenBudget } from '../ai/utils/tokenCounter.js'

/**
 * 对话消息结构（与模型接口保持一致）
 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * 全局系统提示词
 * 定义模型的身份、职责与回答约束。
 * 抽成常量可避免在多个方法中重复维护同一段文本。
 */
const systemMessage: ChatMessage = {
  role: 'system',
  content: `
你是一个 AI 技术助手，通过 DeepSeek API 提供服务。

你的主要职责是帮助用户解决前端、后端和人工智能应用开发问题。

请遵守以下规则：
1. 使用中文回答。
2. 不得声称自己是 Claude、GPT 或其他模型。
3. 不确定的信息必须明确说明。
4. 回答技术问题时，尽量解释原理并提供可运行的代码。
5. 不要编造自己的知识截止日期或技术能力。
`,
}

/**
 * 非流式对话
 * @param messages 前端传入的对话历史（不含 system）
 * @returns 规范化后的结果：answer / model / usage
 */
export async function chatWithAI(messages: ChatMessage[]) {
  const result = await callDeepSeek([systemMessage, ...messages])

  return {
    // 正常情况下 choices 至少有一项；使用可选链兜底，避免异常响应导致崩溃
    answer: result.choices[0]?.message.content ?? '',
    model: result.model,
    usage: result.usage,
  }
}

/**
 * 流式对话（无状态）
 * 将系统提示词拼接在消息列表最前面，再透传模型返回的增量文本。
 *
 * 为什么用 async generator？
 * - 调用方可以逐段消费，配合 SSE 实时写给浏览器；
 * - 便于在 for-await 循环中统一处理取消信号。
 *
 * @param messages 前端传入的对话历史（不含 system）
 * @param signal 取消信号，透传给底层 fetch
 */
export async function* chatWithAIStream(messages: ChatMessage[], signal?: AbortSignal) {
  const allMessages = [systemMessage, ...messages]

  for await (const chunk of streamDeepSeek(allMessages, signal)) {
    yield chunk
  }
}

/**
 * 会话内流式对话（持久化）
 * 执行流程：
 * 1. 校验输入非空；
 * 2. 先把用户消息写入数据库；
 * 3. 读取该会话最近 20 条消息作为上下文（此时已包含刚写入的用户消息）；
 * 4. 流式生成回答，边生成边 yield 给控制器；
 * 5. 无论成功、异常还是被取消，都在 finally 中把已生成的内容写入数据库。
 *
 * 为什么要放 finally？
 * - 用户在生成中途点击"停止"时，已经生成的部分内容也应保留；
 * - 发生异常时同样保留已有片段，避免上下文断裂。
 * - 内容为空（完全没有生成）时不写入，避免出现空消息。
 *
 * @param conversationId 会话 ID
 * @param content 本次用户输入
 * @param signal 取消信号
 */
export async function* chatWithConversation(
  conversationId: string,
  content: string,
  signal?: AbortSignal,
) {
  if (!content.trim()) {
    throw new Error('消息内容不能为空')
  }

  // 1. 保存用户消息
  await messageService.createMessage({
    conversationId,
    role: 'user',
    content,
  })

  // 2. 查询最近 20 条消息（按时间正序返回，便于直接构造成上下文）
  const history = await messageService.getRecentMessages(conversationId, 20)

  // 3. 转换成 AI 所需格式（去掉数据库额外字段，如 id/created_at）
  const messages: ChatMessage[] = history.map((item) => ({
    role: item.role,
    content: item.content,
  }))

  // 用于聚合完整回答，便于最终落库
  let answer = ''

  try {
    for await (const chunk of chatWithAIStream(messages, signal)) {
      answer += chunk
      yield chunk
    }
  } finally {
    if (answer.trim()) {
      await messageService.createMessage({
        conversationId,
        role: 'assistant',
        content: answer,
      })
    }
  }
}
/**
 * 使用 LangChain + MySQL 历史消息进行非流式多轮对话。
 *
 * 执行顺序特意设计为"先读历史，再保存当前用户消息"：
 * 1. getRecentMessages 读取的是本次问题之前的最近 20 条消息；
 * 2. 当前 content 作为独立的 human 变量传给模型；
 * 3. 这样历史插槽与本次问题不会重复包含同一条用户消息。
 *
 * 持久化策略：
 * - 用户消息在调用模型前保存，确保模型失败时仍能保留用户输入；
 * - AI 回答只在完整生成成功后保存，因此失败时不会写入半截回答。
 *
 * Agent 说明：本函数已接入 executeToolAndGetAnswer，模型可在多轮循环中调用工具；
 * 数据库只保存最终 answer，不持久化中间工具调用过程。
 *
 * @param conversationId 会话 ID，用于查询和写入 messages 表
 * @param content 本次用户输入
 * @returns 完整 AI 回答文本
 * @throws 当 content 为空白或数据库/模型调用失败时抛出异常
 */
export async function chatWithConversationLangChain(
  conversationId: string,
  content: string,
): Promise<string> {
  if (!content.trim()) {
    throw new Error('消息内容不能为空')
  }

  // 1. 从 MySQL 获取最近 20 条历史消息；此时还未保存本次问题，避免上下文重复
  const recentMessages = await messageService.getRecentMessages(conversationId, 20)

  // 2. 转换成 LangChain 所需的消息格式。
  // 数据库理论上只存 user/assistant，这里再次过滤可保证模型不会收到 system 等其他角色；
  // 同时去掉 id、conversation_id、created_at 等模型不需要的字段。
  const history = recentMessages
    .filter((item) => {
      return item.role === 'user' || item.role === 'assistant'
    })
    .map((item) => ({
      role: item.role as 'user' | 'assistant',
      content: item.content,
    }))

  // 3. 保存本次用户消息；它会在下一次请求时成为历史上下文的一部分
  await messageService.createMessage({
    conversationId,
    role: 'user',
    content,
  })

  // 4. 将历史消息和当前问题交给 LangChain，等待完整回答生成
  const result = await executeToolAndGetAnswer(content, history)

  const answer = result.answer

  // 5. 非流式场景下回答已完整，直接作为一条 assistant 消息落库
  await messageService.createMessage({
    conversationId,
    role: 'assistant',
    content: answer,
  })

  return answer
}

/**
 * LangChain + MySQL 多轮流式对话（持久化）。
 *
 * 与非流式版本一样，先读取旧历史、再保存当前用户消息，避免本次问题重复进入上下文。
 * 随后逐块消费 streamAgentWithHistory：
 * - Agent 工具过程通过 onToolTrace 回调实时上报，并记录到后端日志；
 * - chunk 立即 yield 给控制器，控制器实时写入 SSE；
 * - answer 在 Service 内累积，用于最终保存完整 assistant 消息。
 *
 * finally 落库的意义：
 * - 正常结束时保存完整回答；
 * - 用户中途停止或网络异常时，仍保留已经生成的部分内容；
 * - 若一个字符都未生成，则不写入空消息。
 *
 * @param conversationId 会话 ID
 * @param content 本次用户输入
 * @param signal 可选取消信号，由控制器在客户端断开时触发
 * @param onToolTrace 可选工具过程回调，Controller 用它向前端推送 tool_trace SSE 事件
 * @yields AI 回答的增量文本片段
 */
export async function* chatWithConversationLangChainStream(
  conversationId: string,
  content: string,
  signal?: AbortSignal,
  onToolTrace?: (trace: AgentToolTrace) => void,
) {
  if (!content.trim()) {
    throw new Error('消息内容不能为空')
  }

  // 读取最近 20 条历史消息：先按条数粗筛，再按 Token 预算精筛，双重限制上下文长度
  const recentMessages = await messageService.getRecentMessages(conversationId, 20)

  // 过滤并转换为 Agent 所需的消息格式：
  // 数据库里可能混有 system 等角色，这里只保留参与多轮对话的 user / assistant
  const history = recentMessages
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .map((item) => ({
      role: item.role as 'user' | 'assistant',
      content: item.content,
    }))

  // 历史消息 Token 预算上限。
  // 2000 是留有余量的经验值：既保证多轮上下文连贯，又给当前问题与模型输出留出窗口空间
  const HISTORY_TOKEN_BUDGET = 2000

  // 按「完整对话轮次」裁剪历史消息：
  // 从最新一轮往前保留，宁可少留一轮也不把一轮问答拆断，避免模型看到残缺上下文
  const historyBudgetResult = trimMessagesByTokenBudget(history, HISTORY_TOKEN_BUDGET)

  // 最终传给 Agent 的历史消息（可能少于上面的 20 条，取决于 Token 占用）
  const trimmedHistory = historyBudgetResult.messages

  // 1. 保存用户消息
  await messageService.createMessage({
    conversationId,
    role: 'user',
    content,
  })

  // 2. 创建助手占位消息，获取 messageId
  const assistantMessage = await messageService.createMessage({
    conversationId,
    role: 'assistant',
    content: '正在生成...',
  })

  let answer = ''

  // 收集本次对话的全部工具调用快照，仅用于生成结束后的汇总日志（不参与落库与前端展示）
  const toolTraces: AgentToolTrace[] = []

  // 同一次工具调用会先后触发 running 与 success/error 两个回调，
  // 必须保证 running 的 INSERT 先落库、success/error 的 UPDATE 后执行，
  // 否则 UPDATE 会因找不到记录而静默失败（affectedRows=0，结果丢失）。
  // 因此用 Map<callId, Promise> 对同一 callId 做串行排队：
  // 后到的事件链到前一个任务之后（.then），不同 callId 之间仍可并发写入。
  const tracePersistenceTasks = new Map<string, Promise<void>>()

  try {
    for await (const chunk of streamAgentWithHistory(trimmedHistory, content, signal, (trace) => {
      toolTraces.push(trace)
      console.log('[Agent Tool Trace]', trace)

      // 取该 callId 上一次的写入任务；首次出现则用已完成的 Promise 作为起点
      const previousTask = tracePersistenceTasks.get(trace.callId) ?? Promise.resolve()

      // 链到上一次任务之后，保证同一 callId 的写入严格按 running → result 顺序执行
      const task = previousTask.then(async () => {
        if (trace.status === 'running') {
          await messageToolTraceService.createToolTrace({
            message_id: assistantMessage.id,
            call_id: trace.callId,
            tool_name: trace.toolName,
            args: trace.args,
            status: 'running',
          })
        } else {
          await messageToolTraceService.updateToolTrace(assistantMessage.id, trace.callId, {
            status: trace.status,
            result: trace.result ?? null,
            error: trace.error ?? null,
            duration: trace.duration ?? null,
          })
        }
      })

      tracePersistenceTasks.set(trace.callId, task)

      // 保持原有 SSE 工具追踪推送
      onToolTrace?.(trace)
    })) {
      answer += chunk
      yield chunk
    }

    console.log('[Agent Tool Traces Summary]', toolTraces)
  } finally {
    // 3. 等待所有工具记录写入完成，避免消息删除时产生外键冲突
    await Promise.allSettled([...tracePersistenceTasks.values()])

    if (answer.trim()) {
      await messageService.updateMessageContent(assistantMessage.id, answer)
    } else {
      await messageService.deleteMessageById(assistantMessage.id)
    }
  }
}
