/**
 * ============================================================
 * LangChain 模型封装（DeepSeek）
 * ============================================================
 * 该文件用于演示如何通过 LangChain.js 调用 DeepSeek，包含六种典型用法：
 * 1. askWithLangChain：直接传入字符串，适合单轮问答；
 * 2. chatWithLangChain：传入 System / Human / AI 消息数组，适合多轮对话；
 * 3. askWithPromptTemplate：使用提示词模板，把角色、问题等变量与模板分离；
 * 4. askWithChain：用 LCEL .pipe() 组装 模板→模型→解析器 的一次性调用链；
 * 5. streamWithChain：用 LCEL 的 chain.stream 实现流式（逐块）输出；
 * 6. batchWithChain：用 LCEL 的 chain.batch 一次并发处理多个问题。
 *
 * 说明：
 * - DeepSeek 提供 OpenAI 兼容接口，因此这里复用 @langchain/openai 的 ChatOpenAI，
 *   只需要把 baseURL 指向 DeepSeek，并复用项目已有的 aiConfig 配置；
 * - 该模块目前主要用于学习/验证 LangChain 能力，尚未接入正式聊天流程；
 * - 与 src/ai/models/deepseek.ts 的手写 fetch 方案相比，LangChain 负责消息结构、
 *   提示词模板和模型调用封装，业务代码更聚焦于"传什么消息、拿什么结果"。
 */

import { ChatOpenAI } from '@langchain/openai'
import { ChatPromptTemplate } from '@langchain/core/prompts'
// 输出解析器：从模型返回的 AIMessage 中自动提取纯文本 content，供 LCEL 链路使用
import { StringOutputParser } from '@langchain/core/output_parsers'
import { aiConfig } from '../../config/ai.config'
import { SystemMessage, HumanMessage, AIMessage } from '@langchain/core/messages'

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
