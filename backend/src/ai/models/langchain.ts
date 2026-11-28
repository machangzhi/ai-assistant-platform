/**
 * ============================================================
 * LangChain 模型封装（DeepSeek）
 * ============================================================
 * 该文件用于演示如何通过 LangChain.js 调用 DeepSeek，包含三种典型用法：
 * 1. askWithLangChain：直接传入字符串，适合单轮问答；
 * 2. chatWithLangChain：传入 System / Human / AI 消息数组，适合多轮对话；
 * 3. askWithPromptTemplate：使用提示词模板，把角色、问题等变量与模板分离。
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
