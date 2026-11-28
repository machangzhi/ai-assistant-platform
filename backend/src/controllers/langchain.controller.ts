/**
 * ============================================================
 * LangChain 测试控制器
 * ============================================================
 * 该文件提供三个用于学习/验证 LangChain 的 HTTP 接口：
 * 1. test：单轮问答，验证最基本的模型调用；
 * 2. chatTest：多轮对话，验证 System / Human / AI 消息上下文；
 * 3. promptTest：提示词模板，验证变量插值与角色定制。
 *
 * 与其他控制器保持一致：
 * - 负责读取和校验请求参数；
 * - 调用 AI 模型层，不直接编写模型请求细节；
 * - 返回统一结构 { code, message, data }；
 * - 捕获异常并返回 400/500，避免把内部错误堆栈暴露给客户端。
 */

import type { Request, Response } from 'express'
import { askWithLangChain, chatWithLangChain, askWithPromptTemplate } from '../ai/models/langchain'

/**
 * LangChain 单轮问答测试。
 *
 * 接口：POST /api/langchain/test
 * 请求体：{ "prompt": "你的问题" }
 * 成功响应：{ code: 200, message: 'LangChain 调用成功', data: { answer } }
 *
 * @param req Express 请求对象，从 body 中读取 prompt
 * @param res Express 响应对象
 */
export async function test(req: Request, res: Response) {
  try {
    const { prompt } = req.body

    // 入参边界校验：必须是字符串且去除首尾空白后非空
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({
        code: 400,
        message: 'prompt 不能为空',
      })
      return
    }

    // trim 后再交给模型，避免把无意义的首尾空白传入提示词
    const answer = await askWithLangChain(prompt.trim())

    res.json({
      code: 200,
      message: 'LangChain 调用成功',
      data: {
        answer,
      },
    })
  } catch (error) {
    // 记录服务端日志便于排查 API Key、网络、模型名等问题；
    // 对客户端只返回通用错误信息，不泄露内部细节
    console.error('LangChain 调用失败：', error)

    res.status(500).json({
      code: 500,
      message: 'LangChain 调用失败',
    })
  }
}

/**
 * LangChain 多轮对话测试。
 *
 * 接口：POST /api/langchain/chat-test
 * 请求体：无（使用模型层内置的固定演示消息）
 * 用途：观察模型如何根据 SystemMessage 与历史 AIMessage 回答追问。
 *
 * @param req Express 请求对象（当前接口无需读取参数）
 * @param res Express 响应对象
 */
export async function chatTest(req: Request, res: Response) {
  try {
    const answer = await chatWithLangChain()

    res.json({
      code: 200,
      message: 'LangChain 多轮对话成功',
      data: {
        answer,
      },
    })
  } catch (error) {
    console.error('LangChain 多轮对话失败：', error)

    res.status(500).json({
      code: 500,
      message: 'LangChain 多轮对话失败',
    })
  }
}

/**
 * Prompt Template 测试。
 *
 * 接口：POST /api/langchain/prompt-test
 * 请求体：{ "question": "你的问题", "role": "可选，技术角色，默认 Vue" }
 * 示例：{ "question": "什么是响应式？", "role": "React" }
 *
 * @param req Express 请求对象，从 body 中读取 question 与可选 role
 * @param res Express 响应对象
 */
export async function promptTest(req: Request, res: Response) {
  try {
    const { question, role } = req.body

    // question 为必填项；role 为可选项，非法或空值时回退为 Vue
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({
        code: 400,
        message: 'question 不能为空',
      })
      return
    }

    const answer = await askWithPromptTemplate(
      question.trim(),
      typeof role === 'string' && role.trim() ? role.trim() : 'Vue',
    )

    res.json({
      code: 200,
      message: 'Prompt Template 调用成功',
      data: { answer },
    })
  } catch (error) {
    console.error('Prompt Template 调用失败：', error)

    res.status(500).json({
      code: 500,
      message: 'Prompt Template 调用失败',
    })
  }
}
