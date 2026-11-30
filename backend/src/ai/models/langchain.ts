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
 * - 文件末尾的 testToolCalling / executeToolCalls / executeToolAndGetAnswer
 *   用于学习 LangChain Tools（工具调用），演示"模型决策 -> 执行工具 -> 回传结果"的完整闭环。
 * - 与 src/ai/models/deepseek.ts 的手写 fetch 方案相比，LangChain 负责消息结构、
 *   提示词模板和模型调用封装，业务代码更聚焦于"传什么消息、拿什么结果"。
 */

import { ChatOpenAI } from '@langchain/openai'
// MessagesPlaceholder 是提示词中的"消息数组插槽"：invoke 时会把整个历史消息列表
// 原样展开到该位置，而不是把多条历史拼成一段普通字符串
import { ChatPromptTemplate, MessagesPlaceholder } from '@langchain/core/prompts'
// 输出解析器：从模型返回的 AIMessage 中自动提取纯文本 content，供 LCEL 链路使用
import { StringOutputParser } from '@langchain/core/output_parsers'
import { aiConfig } from '../../config/ai.config'
import { SystemMessage, HumanMessage, AIMessage, ToolMessage } from '@langchain/core/messages'
// 计算器工具实例：executeToolCalls 中直接按其 name 匹配后调用
import { calculatorTool } from '../tools/calculator.js'
// tools：工具数组，传给 bindTools 让模型知道可用的工具清单
// toolsMap：以名称为键的工具映射，用于执行模型返回的 tool_calls
import { tools } from '../tools/index.js'
import { toolsMap } from '../tools/index.js'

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
 * 多工具场景应改用 toolsMap 按名称动态查找。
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
 * 执行工具并将结果交还模型，得到最终自然语言答案（完整的工具调用闭环）。
 *
 * 两轮模型调用：
 *   第一轮：模型输出 AIMessage.tool_calls（决定调用哪个工具、传什么参数）；
 *   执行工具：根据 tool_calls 调用真实工具，得到结果；
 *   第二轮：把 [用户问题, 第一轮 AIMessage, ToolMessage...] 一起发给模型，
 *           模型基于工具结果生成最终回答。
 *
 * 为什么第二轮要同时传入 aiMessage？
 * - 模型的工具调用请求本身属于对话历史的一部分；
 * - ToolMessage 通过 tool_call_id 与对应的 tool_call 建立关联（协议要求），
 *   缺少原始 AIMessage 或 ID 不匹配时，模型/接口会报错。
 *
 * 若模型判断无需工具（tool_calls 为空），直接返回第一轮的文本回答。
 *
 * @param question 用户问题
 * @returns answer（最终自然语言回答）与 toolResults（工具执行明细）
 * @throws 工具调用缺少 id、找不到对应工具时抛错
 */
export async function executeToolAndGetAnswer(question: string) {
  // 1. 第一次调用模型：让它决定是否需要工具、需要哪个工具
  const aiMessage = await modelWithTools.invoke(question)

  // 2. 获取工具调用请求
  const toolCalls = aiMessage.tool_calls ?? []

  // 模型认为问题无需工具时，直接以第一轮回答作为最终答案
  if (toolCalls.length === 0) {
    return {
      answer: String(aiMessage.content),
      toolResults: [],
    }
  }

  // 3. 准备工具结果：toolMessages 用于回传模型，toolResults 用于接口展示
  const toolMessages: ToolMessage[] = []
  const toolResults = []

  for (const toolCall of toolCalls) {
    // 1. 校验工具调用 ID：ToolMessage 必须通过 tool_call_id 与调用请求配对
    if (!toolCall.id) {
      throw new Error('工具调用缺少 tool_call_id')
    }

    // 2. 根据工具名称动态查找工具，支持未来注册多个工具
    const selectedTool = toolsMap.get(toolCall.name)

    // 3. 模型可能返回不存在的工具名（幻觉），这里显式报错便于排查
    if (!selectedTool) {
      throw new Error(`未找到工具：${toolCall.name}`)
    }

    // 4. 以标准 tool_call 结构调用工具，LangChain 会自动完成参数校验并返回 ToolMessage
    const toolMessage = await selectedTool.invoke({
      type: 'tool_call',
      name: toolCall.name,
      args: toolCall.args,
      id: toolCall.id,
    })

    // 提取真正的工具执行结果：content 可能是字符串或内容块数组，统一转为字符串
    const result =
      typeof toolMessage.content === 'string'
        ? toolMessage.content
        : JSON.stringify(toolMessage.content)

    // 5. 保存工具执行明细，便于接口返回给前端观察调用过程
    toolResults.push({
      toolName: toolCall.name,
      args: toolCall.args,
      result,
    })

    // 6. 将工具结果封装成 ToolMessage，tool_call_id 必须与请求中的 id 一致，
    //    否则第二轮模型调用会因协议不匹配而失败
    toolMessages.push(
      new ToolMessage({
        content: String(result),
        tool_call_id: toolCall.id,
      }),
    )
  }

  // 5. 第二轮调用：把用户问题、模型原始工具调用消息、工具结果一起交还模型，
  //    让模型基于真实计算结果生成最终自然语言回答
  const finalMessage = await langChainModel.invoke([
    new HumanMessage(question),
    aiMessage,
    ...toolMessages,
  ])

  return {
    answer:
      typeof finalMessage.content === 'string'
        ? finalMessage.content
        : JSON.stringify(finalMessage.content),
    toolResults,
  }
}
