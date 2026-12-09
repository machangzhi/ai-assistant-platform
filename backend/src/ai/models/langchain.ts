/**
 * ============================================================
 * LangChain 模型封装（DeepSeek）
 * ============================================================
 * 该文件用于演示如何通过 LangChain.js 调用 DeepSeek，包含八种典型用法：
 * 1. askWithLangChain：直接传入字符串，适合单轮问答；
 * 2. chatWithLangChain：传入 System / Human / AI 消息数组，适合多轮对话；
 * 3. askWithPromptTemplate：使用提示词模板，把角色、问题等变量与模板分离；
 * 4. askWithChain：用 LCEL .pipe() 组装 模板→模型→解析器 的一次性调用链；
 * 5. streamWithChain：用 LCEL 的 chain.stream 实现流式（逐块）输出；
 * 6. batchWithChain：用 LCEL 的 chain.batch 一次并发处理多个问题；
 * 7. chatWithHistory：通过 MessagesPlaceholder 注入历史消息，完成非流式多轮对话；
 * 8. streamChatWithHistory：在历史上下文基础上流式输出，并支持 AbortSignal 取消。
 *
 * 说明：
 * - DeepSeek 提供 OpenAI 兼容接口，因此这里复用 @langchain/openai 的 ChatOpenAI，
 *   只需要把 baseURL 指向 DeepSeek，并复用项目已有的 aiConfig 配置；
 * - 前面的 test/chain/stream/batch 函数主要用于学习和验证 LangChain 能力；
 *   chatWithHistory 与 streamChatWithHistory 已接入带 MySQL 持久化的会话聊天流程；
 * - 文件末尾的 testToolCalling / executeToolCalls 用于学习工具调用识别与手动执行；
 *   executeToolAndGetAnswer 已升级为支持多轮工具调用的 Agent 循环（非流式）；
 *   streamAgentWithHistory 在 Agent 循环基础上增加工具过程回调与最终答案流式输出，
 *   并通过 onToolTrace 把 running/success/error 过程实时推给上层。
 * - 与 src/ai/models/deepseek.ts 的手写 fetch 方案相比，LangChain 负责消息结构、
 *   提示词模板和模型调用封装，业务代码更聚焦于"传什么消息、拿什么结果"。
 */

import { ChatOpenAI } from '@langchain/openai'
// MessagesPlaceholder 是提示词中的"消息数组插槽"：invoke 时会把整个历史消息列表
// 原样展开到该位置，而不是把多条历史拼成一段普通字符串
import { ChatPromptTemplate, MessagesPlaceholder } from '@langchain/core/prompts'
// 输出解析器：从模型返回的 AIMessage 中自动提取纯文本 content，供 LCEL 链路使用
import { StringOutputParser } from '@langchain/core/output_parsers'
import { aiConfig } from '../../config/ai.config.js'
import {
  SystemMessage,
  HumanMessage,
  AIMessage,
  AIMessageChunk,
  ToolMessage,
  BaseMessage,
} from '@langchain/core/messages'
// 计算器工具实例：executeToolCalls 中直接按其 name 匹配后调用（学习演示用）
import { calculatorTool } from '../tools/calculator.js'
// tools：工具数组，传给 bindTools 让模型知道可用的工具清单
// executeTool：统一工具执行入口，按名称分发到具体工具，executeToolAndGetAnswer 中使用
import { tools, executeTool } from '../tools/index.js'

/**
 * 初始化 LangChain 聊天模型实例。
 *
 * 配置项含义：
 * - model：模型名称，例如 deepseek-chat，来自环境变量 DEEPSEEK_MODEL；
 * - apiKey：DeepSeek API Key，来自环境变量 DEEPSEEK_API_KEY；
 * - configuration.baseURL：底层 OpenAI SDK 的请求地址，这里指向 DeepSeek 的
 *   OpenAI 兼容端点（例如 https://api.deepseek.com）。
 *
 * 该实例在模块加载时创建一次，后续多次调用共享同一份配置。
 */
export const langChainModel = new ChatOpenAI({
  model: aiConfig.model,
  apiKey: aiConfig.apiKey,
  configuration: {
    baseURL: aiConfig.baseURL,
  },
})

/**
 * 使用 LangChain 调用 DeepSeek：单轮问答。
 *
 * 调用链：
 * prompt 字符串 -> langChainModel.invoke -> AIMessage -> 提取纯文本答案。
 *
 * @param prompt 用户输入的问题或指令
 * @returns 模型生成的文本内容
 */
export async function askWithLangChain(prompt: string): Promise<string> {
  // invoke 支持直接传入字符串，LangChain 会将其包装为一条用户消息
  const result = await langChainModel.invoke(prompt)

  // 大多数聊天模型返回字符串内容，直接返回即可
  if (typeof result.content === 'string') {
    return result.content
  }

  // 某些模型/配置可能返回结构化内容块数组，这里统一转换为字符串，
  // 保证该函数始终返回 string，方便控制器直接放入响应体
  return result.content
    .map((item) => {
      return typeof item === 'string' ? item : JSON.stringify(item)
    })
    .join('')
}

/**
 * 使用 LangChain 进行多轮对话。
 *
 * 该函数使用一组固定的演示消息，展示三种消息角色的作用：
 * - SystemMessage：设定模型身份、回答语言和行为边界；
 * - HumanMessage：表示用户提问；
 * - AIMessage：表示历史 assistant 回答，用于提供上下文。
 *
 * 实际业务中应把消息数组改为参数，由会话历史动态构建。
 *
 * @returns 模型针对最后一条用户问题生成的回答内容
 */
export async function chatWithLangChain() {
  const messages = [
    // 系统消息：约束模型扮演 Vue 前端专家，并使用中文回答
    new SystemMessage('你是一名专业的 Vue 前端开发专家，请用中文回答。'),

    // 第一轮用户问题
    new HumanMessage('什么是 Vue 3 Composition API？'),

    // 第一轮模型回答：作为历史上下文传给模型
    new AIMessage('Composition API 是 Vue 3 提供的一种组织组件逻辑的方式。'),

    // 第二轮用户追问：模型会结合上面的历史消息生成回答
    new HumanMessage('它相比 Options API 有什么优势？'),
  ]

  // 传入消息数组时，LangChain 会按顺序构造完整对话上下文
  const result = await langChainModel.invoke(messages)

  return result.content
}

/**
 * 使用 Prompt Template 调用模型。
 *
 * 模板把"提示词结构"与"具体变量"分离：
 * - system 模板中的 {role} 控制模型扮演的角色；
 * - human 模板中的 {question} 是用户实际问题。
 *
 * 执行时分两步：
 * 1. promptTemplate.invoke 把变量填充进模板，生成消息列表；
 * 2. langChainModel.invoke 把这些消息发送给模型。
 *
 * @param question 用户问题
 * @param role 模型扮演的技术角色，默认 Vue
 * @returns 模型生成的回答内容
 */
export async function askWithPromptTemplate(question: string, role = 'Vue') {
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 {role} 开发工程师，请使用中文回答。'],
    ['human', '{question}'],
  ])

  // 填充模板变量，得到可直接传给聊天模型的 PromptValue
  const messages = await promptTemplate.invoke({
    role,
    question,
  })

  const result = await langChainModel.invoke(messages)

  return result.content
}
/**
 * 使用 LCEL（LangChain Expression Language）构建调用链：一次性问答。
 *
 * LCEL 核心思想是用 `.pipe()` 把多个步骤"串"成一条可复用的链，
 * 每一步接收上一步的输出作为输入，形成声明式的数据流水线：
 *
 *   promptTemplate  ->  langChainModel  ->  StringOutputParser
 *   (填变量)            (调模型)            (提取纯文本)
 *
 * 与 askWithPromptTemplate 的区别：
 * - 之前需要手动"先 invoke 模板，再 invoke 模型，再取 content"；
 * - LCEL 把这些步骤组装成 chain，调用方只需 `chain.invoke(变量)` 即可。
 *
 * StringOutputParser 的作用：
 * - 模型返回的是 AIMessage 对象（含 content、usage 等字段）；
 * - 该 Parser 自动从中抽取纯文本字符串，省去手动判空和类型转换。
 *
 * @param question 用户问题
 * @param role 模型扮演的技术角色，默认 Vue
 * @returns 模型生成的纯文本回答
 */
export async function askWithChain(question: string, role = 'Vue'): Promise<string> {
  // 1. 定义提示词模板：{role} 和 {question} 是后续 invoke 时要填充的变量
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 {role} 开发工程师，请使用中文回答。'],
    ['human', '{question}'],
  ])

  // 2. 使用 LCEL 组合 Chain：模板 -> 模型 -> 输出解析器
  //    .pipe() 返回一个新的 Runnable，可继续 .pipe() 或直接 invoke
  const chain = promptTemplate.pipe(langChainModel).pipe(new StringOutputParser())

  // 3. 执行 Chain：一次性把变量对象传入，整条链路自动跑完，得到最终字符串
  const answer = await chain.invoke({
    role,
    question,
  })

  return answer
}

/**
 * 使用 LCEL 实现流式输出：逐块（chunk）返回模型生成内容。
 *
 * 与 askWithChain 的区别：
 * - askWithChain 用 invoke，等模型全部生成完才返回完整答案；
 * - 这里用 chain.stream，返回一个 AsyncIterable，每来一块就 yield 一块，
 *   控制器层据此以 SSE（text/event-stream）推给前端，实现"打字机"效果。
 *
 * 函数声明为 `async function*`（异步生成器）：
 * - 返回的是 AsyncGenerator，调用方用 `for await...of` 迭代；
 * - 这里只是把 LangChain 的 stream 透传出去，方便控制器专注 SSE 协议组装。
 *
 * @param question 用户问题
 * @param role 模型扮演的技术角色，默认 Vue
 * @yields 模型逐块生成的文本片段（string）
 */
export async function* streamWithChain(question: string, role = 'Vue') {
  // 复用与 askWithChain 相同的模板与链路结构
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 {role} 开发工程师，请使用中文回答。'],
    ['human', '{question}'],
  ])

  const chain = promptTemplate.pipe(langChainModel).pipe(new StringOutputParser())

  // chain.stream 返回异步迭代器；StringOutputParser 保证每个 chunk 是字符串
  const stream = await chain.stream({
    role,
    question,
  })

  // 逐个把生成片段 yield 出去，控制器收到后写入 SSE 响应流
  for await (const chunk of stream) {
    yield chunk
  }
}

/**
 * 使用 LCEL 批量处理问题：一次请求并发回答多个问题。
 *
 * chain.batch 接收一个"输入数组"，对每个输入独立跑一遍完整链路：
 * - 内部会并发调用模型，结果数组顺序与输入数组一一对应；
 * - 第二个参数是可选配置对象，其中 maxConcurrency 控制同时发起的最大请求数，
 *   避免一次性并发过多请求压垮模型服务或触发限流。
 *
 * 适用场景：批量问答、批量翻译、批量摘要等"同一模板、多组变量"的任务。
 * 注意：这里模板写死了 system 角色（Vue 专家、一句话回答），变量只有 question。
 *
 * @param questions 问题字符串数组
 * @param maxConcurrency 最大并发数，默认 3；由控制器校验为 1-5 的整数后传入
 * @returns 与输入顺序对应的回答数组（string[]）
 */
export async function batchWithChain(questions: string[], maxConcurrency = 3) {
  // 批量场景下模板固定：Vue 专家，每个问题用一句话回答
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 Vue 开发工程师，请用一句话回答。'],
    ['human', '{question}'],
  ])

  const chain = promptTemplate.pipe(langChainModel).pipe(new StringOutputParser())

  // batch 第一个参数是变量对象数组，每个元素对应一次独立的链路执行；
  // 第二个参数 { maxConcurrency } 限制并发度，LangChain 会按批次排队执行
  const results = await chain.batch(
    questions.map((question) => ({
      question,
    })),
    {
      maxConcurrency,
    },
  )

  return results
}
/**
 * 会话历史消息的最小结构。
 *
 * Service 层会先从数据库记录中过滤出 user / assistant 两种角色，再传入本模块；
 * system 提示词由提示词模板统一提供，因此这里不接收 system 角色。
 */
interface HistoryMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * 使用 LangChain 和完整历史消息进行非流式多轮对话。
 *
 * 提示词结构为：
 *   system 固定角色设定 -> history 历史消息插槽 -> human 本次问题
 *
 * MessagesPlaceholder('history') 与普通 {question} 变量的区别：
 * - 普通变量最终只替换一段文本；
 * - MessagesPlaceholder 会接收 BaseMessage[]，并把每条消息按原角色展开到上下文中，
 *   让模型明确区分"用户之前说过什么"和"助手之前回答过什么"。
 *
 * 注意：调用方传入的 history 不应包含本次 question，否则本次问题会在末尾重复出现。
 *
 * @param history 当前问题之前的历史消息，按时间正序排列
 * @param question 本次用户问题
 * @returns 模型生成的完整纯文本回答
 */
export async function chatWithHistory(
  history: HistoryMessage[],
  question: string,
): Promise<string> {
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 Vue 开发工程师，请结合完整对话历史，用中文回答。'],
    new MessagesPlaceholder('history'),
    ['human', '{question}'],
  ])

  // 先把数据库的 role/content 结构转换为 LangChain 的消息实例，再填充模板。
  // HumanMessage 与 AIMessage 会保留各自角色，供模型构建多轮上下文。
  const messages = await promptTemplate.invoke({
    history: history.map((item) => {
      if (item.role === 'user') {
        return new HumanMessage(item.content)
      }

      return new AIMessage(item.content)
    }),
    question,
  })

  // 非流式 invoke 会等待模型生成完毕后返回完整 AIMessage
  const result = await langChainModel.invoke(messages)

  // 常规聊天响应的 content 是字符串，可直接返回
  if (typeof result.content === 'string') {
    return result.content
  }

  // 兼容内容块数组：文本块原样保留，其他结构化块序列化后拼接，
  // 确保 Service 层始终拿到可落库的 string
  return result.content
    .map((item) => {
      return typeof item === 'string' ? item : JSON.stringify(item)
    })
    .join('')
}

/**
 * 使用历史消息进行 LCEL 流式对话。
 *
 * 与 chatWithHistory 使用相同的提示词结构，但改用：
 *   promptTemplate -> langChainModel -> StringOutputParser
 * 组装的 chain.stream。每生成一小段文本就 yield 给调用方，Service 层同时负责：
 * 1. 把片段透传给控制器写入 SSE；
 * 2. 累积完整回答，最终保存到 MySQL。
 *
 * @param history 当前问题之前的历史消息，按时间正序排列
 * @param question 本次用户问题
 * @param signal 可选取消信号；客户端断开时由控制器触发，LangChain 会中止模型请求
 * @yields 模型逐块生成的文本片段
 */
export async function* streamChatWithHistory(
  history: HistoryMessage[],
  question: string,
  signal?: AbortSignal,
) {
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ['system', '你是一名专业的 Vue 开发工程师，请结合完整对话历史，用中文回答。'],
    new MessagesPlaceholder('history'),
    ['human', '{question}'],
  ])

  // StringOutputParser 将模型输出的 AIMessageChunk 转成纯文本片段，
  // 使下游无需了解 LangChain 消息对象的内部结构
  const chain = promptTemplate.pipe(langChainModel).pipe(new StringOutputParser())

  // stream 第一个参数是模板变量，第二个参数是运行时配置。
  // signal 放在运行时配置中，可沿 LCEL 链传递到底层模型请求，实现取消生成。
  const stream = await chain.stream(
    {
      history: history.map((item) => {
        if (item.role === 'user') {
          return new HumanMessage(item.content)
        }

        return new AIMessage(item.content)
      }),
      question,
    },
    {
      signal,
    },
  )

  // 异步迭代模型流；每次只产出一个增量片段，不在这里做持久化或 HTTP 写入
  for await (const chunk of stream) {
    yield chunk
  }
}
/**
 * 绑定了工具的聊天模型实例。
 *
 * bindTools 的作用：
 * - 把工具的 name、description、参数 JSON Schema 一并随请求发给模型；
 * - 模型据此判断"是否需要调用工具、调用哪个工具、传什么参数"；
 * - 绑定只影响请求内容，不改变模型本身，也不会自动执行工具。
 *
 * 返回值类型仍是 Runnable，可直接 invoke，但响应中的 AIMessage 可能包含
 * tool_calls 字段（而非普通文本），需要在业务代码中自行执行并回传结果。
 */
export const modelWithTools = langChainModel.bindTools(tools)

/**
 * 测试模型是否能够识别工具调用（只观察决策，不执行工具）。
 *
 * 用途：学习阶段验证"模型是否会在合适的问题上返回 tool_calls"。
 * 例如提问"128 乘以 256 等于多少"时，预期返回：
 *   toolCalls: [{ name: 'calculator', args: { a: 128, b: 256, operation: 'multiply' } }]
 *
 * 注意：这里只把模型的原始响应透出，实际计算并未发生，
 * 因此 content 可能为空或只是模型的过渡性说明。
 *
 * @param question 用户问题
 * @returns content（模型文本内容）与 toolCalls（模型请求的工具调用列表）
 */
export async function testToolCalling(question: string) {
  const result = await modelWithTools.invoke(question)

  return {
    content: result.content,
    toolCalls: result.tool_calls,
  }
}

/**
 * 执行模型返回的工具调用（手动匹配工具，不把结果回传模型）。
 *
 * 流程：
 * 1. 调用绑定工具的模型，得到包含 tool_calls 的 AIMessage；
 * 2. 遍历 tool_calls，按 name 匹配到 calculatorTool；
 * 3. 执行工具，收集每个调用的参数与结果。
 *
 * 与 executeToolAndGetAnswer 的区别：
 * - 本函数只演示"如何执行工具"，返回的是工具原始结果；
 * - 不会把 ToolMessage 再次交还模型，因此模型不会基于结果生成自然语言答案。
 *
 * 注意：这里使用固定 if 匹配单一工具，仅适合学习演示；
 * 生产/多工具场景应改用 tools/index.ts 中的 executeTool() 统一分发。
 *
 * @param question 用户问题
 * @returns 模型的原始 content 与每个工具调用的执行结果
 */
export async function executeToolCalls(question: string) {
  // 1. 让模型判断是否调用工具；没有合适工具时 tool_calls 为空数组或 undefined
  const aiMessage = await modelWithTools.invoke(question)

  // 2. 获取工具调用请求；使用 ?? [] 兜底，避免 undefined 导致遍历报错
  const toolCalls = aiMessage.tool_calls ?? []

  // 3. 逐个执行工具，收集结果用于调试与响应展示
  const toolResults = []

  for (const toolCall of toolCalls) {
    // 仅处理计算器工具；模型可能返回其他名称（或幻觉名称），这里直接跳过
    if (toolCall.name === calculatorTool.name) {
      // 显式 Number() 转换：模型生成的 JSON 参数理论上已是数字，
      // 但部分兼容接口可能返回字符串，转换可避免字符串拼接导致错误结果
      const result = await calculatorTool.invoke({
        a: Number(toolCall.args.a),
        b: Number(toolCall.args.b),
        operation: toolCall.args.operation,
      })

      toolResults.push({
        toolName: toolCall.name,
        args: toolCall.args,
        result,
      })
    }
  }

  return {
    content: aiMessage.content,
    toolResults,
  }
}

/**
 * Agent 模式非流式问答：在循环中反复执行"模型决策 -> 工具调用 -> 结果回填"，
 * 直到模型不再请求工具、直接给出最终答案。
 *
 * 与旧版"固定两轮调用"的区别：
 * - 旧版只支持 模型 -> 工具 -> 模型 的一次闭环；
 * - 本函数支持多轮工具调用，例如模型先查时间、再根据时间做计算，
 *   每一步都会把 AIMessage 与 ToolMessage 追加进 messages，形成完整推理轨迹。
 *
 * 核心机制：
 * 1. messages 同时承载历史对话、当前问题、每轮 AIMessage 和 ToolMessage；
 * 2. 每轮都用绑定工具的 modelWithTools.invoke 让模型决定下一步；
 * 3. tool_calls 为空表示模型已经具备足够信息，直接返回最终答案；
 * 4. MAX_ITERATIONS 防止模型陷入无限工具调用，避免消耗过多 Token 或迟迟不结束。
 *
 * @param question 当前用户问题
 * @param history 历史对话（user/assistant），默认空数组；会转换为对应消息对象放在问题之前
 * @returns answer 最终自然语言答案；toolResults 所有工具执行明细；iterations 实际模型调用轮数
 * @throws 工具调用缺少 id、工具不存在或超过最大轮数时抛错
 */
export async function executeToolAndGetAnswer(
  question: string,
  history: Array<{
    role: 'user' | 'assistant'
    content: string
  }> = [],
) {
  // 最大循环次数，防止 Agent 无限调用工具
  const MAX_ITERATIONS = 5

  // 保存完整对话消息
  const messages: BaseMessage[] = [
    ...history.map((item) => {
      if (item.role === 'user') {
        return new HumanMessage(item.content)
      }

      return new AIMessage(item.content)
    }),
    new HumanMessage(question),
  ]

  // 保存所有工具执行结果
  const toolResults: Array<{
    toolName: string
    args: Record<string, any>
    result: string
  }> = []

  // Agent 执行循环
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    // 1. 调用模型
    const aiMessage = await modelWithTools.invoke(messages)

    // 2. 将模型响应加入消息历史
    messages.push(aiMessage)

    // 3. 获取工具调用请求
    const toolCalls = aiMessage.tool_calls ?? []

    // 4. 如果没有工具调用，说明模型已经生成最终答案
    if (toolCalls.length === 0) {
      return {
        answer:
          typeof aiMessage.content === 'string'
            ? aiMessage.content
            : JSON.stringify(aiMessage.content),
        toolResults,
        iterations: i + 1,
      }
    }

    // 5. 执行模型请求的所有工具
    for (const toolCall of toolCalls) {
      if (!toolCall.id) {
        throw new Error('工具调用缺少 tool_call_id')
      }

      const result = await executeTool(toolCall.name, toolCall.args)

      // 保存工具执行记录
      toolResults.push({
        toolName: toolCall.name,
        args: toolCall.args,
        result,
      })

      // 6. 将工具执行结果加入消息历史
      messages.push(
        new ToolMessage({
          content: result,
          tool_call_id: toolCall.id,
        }),
      )
    }
  }

  // 超过最大循环次数仍未结束
  throw new Error(`Agent 超过最大执行次数：${MAX_ITERATIONS}`)
}

/**
 * Agent 单次工具调用的追踪记录。
 *
 * 同一次调用会先后产生多条记录：running -> success/error。
 * 后端通过 SSE 实时推送给前端，前端据此展示"执行中/成功/失败"的过程卡片。
 */
export interface AgentToolTrace {
  /**
   * 工具调用唯一 ID，直接沿用模型返回的 tool_call_id。
   * 同一次调用的 running / success / error 事件共用此 ID，
   * 前端据此把多条事件合并为一张过程卡片。
   */
  callId: string
  /** 工具名称，与注册中心 tools 中的 name 一致 */
  toolName: string
  /** 模型生成的原始调用参数 */
  args: Record<string, any>
  /** 当前状态：执行中 / 成功 / 失败 */
  status: 'running' | 'success' | 'error'
  /** 成功时的工具返回值（字符串） */
  result?: string
  /** 失败时的错误信息 */
  error?: string
  /** 本次工具执行耗时（毫秒），成功或失败时填写 */
  duration?: number
}

/**
 * Agent + 历史消息 + 流式输出（工具调用循环）。
 *
 * 执行流程（每轮迭代）：
 * 1. 把历史消息与当前问题转换为 LangChain 消息对象，当前问题固定放在最后；
 * 2. 用 modelWithTools.stream（而非 invoke）发起流式请求：
 *    - 每收到一个文本 chunk 立即 yield，「先思考再调工具」的过渡文本也能实时上屏；
 *    - 同时用 AIMessageChunk.concat 把全部 chunk 聚合成一条完整消息，
 *      以便读取本轮模型给出的 tool_calls；
 * 3. 若聚合结果带 tool_calls：通过 onToolTrace 上报「开始执行」，逐个执行工具、
 *    把 ToolMessage 回填进上下文，进入下一轮；
 * 4. 若没有 tool_calls：说明本轮 content 已是最终答案，且它在第 2 步已随 chunk
 *    流式输出过，因此这里直接 return，不能再 yield 一次，
 *    否则前端按增量追加的方式会把同一段回答显示两遍。
 *
 * 为什么决策阶段也用 stream 而不是 invoke？
 * - invoke 必须等模型全部生成完才返回，等待期间前端没有任何输出；
 * - stream 既能把过渡文本实时发出去，又能通过 concat 聚合出 tool_calls，一次调用两用。
 *
 * @param history 历史对话（仅 user/assistant）
 * @param question 当前用户问题
 * @param signal 可选取消信号；客户端断开时停止模型调用与流读取
 * @param onToolTrace 工具过程回调，running/success/error 各触发一次，供 Controller 推送 SSE
 * @yields 最终答案的文本增量（工具过程不通过 yield 返回，而是走 onToolTrace）
 * @throws 问题为空、工具调用缺 id、工具执行失败或超过最大轮数时抛错
 */
export async function* streamAgentWithHistory(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  question: string,
  signal?: AbortSignal,
  onToolTrace?: (trace: AgentToolTrace) => void,
) {
  if (!question.trim()) {
    throw new Error('消息内容不能为空')
  }

  // 工具调用循环的最大轮数，防止模型无限「调工具 → 再调工具」耗尽资源
  const MAX_ITERATIONS = 5

  // 构建完整消息历史：数据库中的 role/content 需要转换成 LangChain 消息对象，
  // 当前问题固定放在最后，作为本轮 Agent 推理的起点
  const messages: BaseMessage[] = [
    ...history.map((item) => {
      if (item.role === 'user') {
        return new HumanMessage(item.content)
      }

      return new AIMessage(item.content)
    }),
    new HumanMessage(question),
  ]

  // Agent 工具调用循环：每轮都可能产生新的 AIMessage 与若干 ToolMessage
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    if (signal?.aborted) {
      return
    }

    // 第一步：流式请求模型，边收边发，同时聚合出完整消息用于判断是否要调用工具
    const modelStream = await modelWithTools.stream(messages, { signal })

    // 聚合容器：首块直接赋值，后续块通过 concat 合并（LangChain 的加法语义）
    let fullMessage: AIMessageChunk | undefined

    for await (const chunk of modelStream) {
      if (signal?.aborted) {
        return
      }

      // 聚合模型返回的所有 Chunk：concat 会合并 content 文本、tool_calls 分片与元信息
      if (!fullMessage) {
        fullMessage = chunk
      } else {
        fullMessage = fullMessage.concat(chunk)
      }

      // 实时向前端发送文本：让「我先查一下」这类过渡文本在工具执行前就能显示。
      // 注意：这段文本已经在此处 yield 出去，调用方不要再重复输出聚合结果。
      if (typeof chunk.content === 'string' && chunk.content) {
        yield chunk.content
      }
    }

    // 把聚合出的 AIMessageChunk 转成标准 AIMessage：
    // 后续逻辑（messages.push、读取 tool_calls）按 AIMessage 语义处理更直观，
    // tool_calls 在这里已从分片合并为完整数组。
    const aiMessage = fullMessage
      ? new AIMessage({
          content: fullMessage.content,
          tool_calls: fullMessage.tool_calls,
          response_metadata: fullMessage.response_metadata,
          usage_metadata: fullMessage.usage_metadata,
        })
      : new AIMessage('')

    messages.push(aiMessage)

    const toolCalls = aiMessage.tool_calls ?? []

    // 第二步：没有工具调用，说明本轮就是在回答用户问题，
    // 其文本已在上面随 chunk 实时 yield 过，这里直接结束，避免重复输出
    if (toolCalls.length === 0) {
      return
    }

    // 第三步：执行模型请求的所有工具
    for (const toolCall of toolCalls) {
      if (!toolCall.id) {
        throw new Error('工具调用缺少 tool_call_id')
      }

      if (signal?.aborted) return

      // 记录工具开始执行的时间
      const startTime = Date.now()

      // 创建工具调用记录
      const trace: AgentToolTrace = {
        // 沿用模型返回的 tool_call_id，保证同一次调用的多条事件能被前端对应起来
        callId: toolCall.id,
        toolName: toolCall.name,
        args: toolCall.args,
        status: 'running',
      }

      // 通知外部：工具开始执行。
      // 使用 { ...trace } 拷贝，避免后续修改 trace 时影响已发送的快照
      onToolTrace?.({ ...trace })

      try {
        // 执行工具
        const result = await executeTool(toolCall.name, toolCall.args)

        // 更新执行结果
        trace.status = 'success'
        trace.result = result
        trace.duration = Date.now() - startTime

        // 通知外部：工具执行成功
        onToolTrace?.({ ...trace })

        // 将工具结果交还给模型
        messages.push(
          new ToolMessage({
            content: result,
            tool_call_id: toolCall.id,
          }),
        )
      } catch (error) {
        // 记录工具执行失败
        trace.status = 'error'
        trace.error = error instanceof Error ? error.message : String(error)
        trace.duration = Date.now() - startTime

        // 通知外部：工具执行失败
        onToolTrace?.({ ...trace })

        throw error
      }
    }
  }

  throw new Error(`Agent 超过最大执行次数：${MAX_ITERATIONS}`)
}
