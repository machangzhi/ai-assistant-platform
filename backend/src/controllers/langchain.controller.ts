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
import {
  askWithLangChain,
  chatWithLangChain,
  askWithPromptTemplate,
  askWithChain,
  streamWithChain,
  batchWithChain,
} from '../ai/models/langchain'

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
/**
 * LCEL Chain 一次性调用测试。
 *
 * 接口：POST /api/langchain/chain-test
 * 请求体：{ "question": "你的问题", "role": "可选，技术角色，默认 Vue" }
 * 成功响应：{ code: 200, message: 'LCEL Chain 调用成功', data: { answer } }
 *
 * 与 promptTest 的区别：
 * - 底层使用 LCEL 组装的 chain（模板 -> 模型 -> StringOutputParser），
 *   控制器无需手动处理 AIMessage，直接拿到字符串答案。
 *
 * @param req Express 请求对象，从 body 读取 question 与可选 role
 * @param res Express 响应对象
 */
export async function chainTest(req: Request, res: Response) {
  try {
    const { question, role } = req.body

    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({
        code: 400,
        message: 'question 不能为空',
      })
      return
    }

    const answer = await askWithChain(
      question.trim(),
      typeof role === 'string' && role.trim() ? role.trim() : 'Vue',
    )

    res.json({
      code: 200,
      message: 'LCEL Chain 调用成功',
      data: { answer },
    })
  } catch (error) {
    console.error('LCEL Chain 调用失败：', error)

    res.status(500).json({
      code: 500,
      message: 'LCEL Chain 调用失败',
    })
  }
}
/**
 * LCEL 流式输出测试（SSE）。
 *
 * 接口：POST /api/langchain/stream-test
 * 请求体：{ "question": "你的问题", "role": "可选，技术角色，默认 Vue" }
 * 响应类型：text/event-stream
 *
 * 与 deepseek.ts 手写 SSE 的区别：
 * - 这里不再手动解析 fetch 的 ReadableStream，而是消费 LangChain chain.stream
 *   返回的异步迭代器，每来一个 chunk 就按 SSE 协议写一行 `data: {...}\n\n`；
 * - 结束时写 `data: [DONE]\n\n`，异常时写 `data: {"error":...}\n\n`，
 *   前端可复用既有的 SSE 解析逻辑。
 *
 * 取消机制：
 * - 使用 AbortController 监听客户端断开（res 'close' 事件），
 *   一旦断开就 abort，停止继续读取模型流，避免浪费 token。
 *
 * @param req Express 请求对象，从 body 读取 question 与可选 role
 * @param res Express 响应对象（以流式方式写入）
 */
export async function streamTest(req: Request, res: Response) {
  const { question, role } = req.body

  if (typeof question !== 'string' || !question.trim()) {
    res.status(400).json({
      code: 400,
      message: 'question 不能为空',
    })
    return
  }

  // AbortController 用于在客户端断开连接时中止后续的模型流式读取
  const abortController = new AbortController()

  // 监听响应流关闭：客户端主动断开（如关闭页面、取消请求）时触发 close；
  // 若此时响应尚未结束，则标记 abort，循环里检测到后会停止读取模型流
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort()
    }
  })

  // 设置 SSE 必备响应头：
  // - Content-Type: text/event-stream 告知浏览器按 SSE 解析；
  // - Cache-Control: no-cache 防止代理/浏览器缓存流内容；
  // - Connection: keep-alive 保持长连接；
  // flushHeaders 立即把头发送出去，让前端进入流式接收状态
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  try {
    // 获取 LCEL 流式异步迭代器（未真正开始消耗，迭代时才逐块拉取）
    const stream = streamWithChain(
      question.trim(),
      typeof role === 'string' && role.trim() ? role.trim() : 'Vue',
    )

    // 逐块消费模型输出：每个 chunk 是一小段文本，按 SSE 协议写入响应
    for await (const chunk of stream) {
      // 客户端已断开则停止，避免继续向已关闭的流写入
      if (abortController.signal.aborted) break

      // SSE 数据行格式：data: <JSON>\n\n（空行表示一条事件结束）
      res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`)
    }

    // 正常结束（非客户端中断）时写入 [DONE] 结束标记并关闭响应
    if (!abortController.signal.aborted) {
      res.write('data: [DONE]\n\n')
      res.end()
    }
  } catch (error) {
    // 若是客户端主动 abort 导致的异常，直接静默返回，不再向已关闭的流写数据
    if (abortController.signal.aborted) return

    console.error('LangChain 流式调用失败：', error)

    // 异常同样走 SSE 事件：写一条 error 数据后结束响应
    res.write(
      `data: ${JSON.stringify({
        error: 'LangChain 流式调用失败',
      })}\n\n`,
    )

    res.end()
  }
}
/**
 * LCEL 批量调用测试。
 *
 * 接口：POST /api/langchain/batch-test
 * 请求体：{ "questions": ["问题1", ...], "maxConcurrency": 可选整数 }
 * 限制：
 * - questions 必须是 1-10 个非空字符串组成的数组（防止一次刷爆模型并发）；
 * - maxConcurrency 可选，必须是 1-5 之间的整数，缺省为 3，控制模型并发请求数。
 * 成功响应：{ code: 200, message: 'LangChain 批量调用成功', data: { results } }
 *
 * 底层调用 chain.batch，返回的 results 顺序与 questions 一一对应。
 *
 * @param req Express 请求对象，从 body 读取 questions 数组
 * @param res Express 响应对象
 */
export async function batchTest(req: Request, res: Response) {
  try {
    const { questions } = req.body

    // 入参边界校验：必须是数组、长度 1-10、每个元素都是非空字符串
    if (
      !Array.isArray(questions) ||
      questions.length === 0 ||
      questions.length > 10 ||
      !questions.every((item) => typeof item === 'string' && item.trim())
    ) {
      res.status(400).json({
        code: 400,
        message: 'questions 必须是 1-10 个非空字符串组成的数组',
      })
      return
    }

    // 读取可选的并发度配置，缺省为 3；与模型层 batchWithChain 的默认值保持一致
    const { maxConcurrency = 3 } = req.body

    // 并发度边界校验：必须是整数且在 1-5 之间，上限用于保护模型服务不被打爆
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 5) {
      res.status(400).json({
        code: 400,
        message: 'maxConcurrency 必须是 1-5 之间的整数',
      })
      return
    }

    // 统一 trim 后交给模型层批量处理，第二个参数控制并发数，结果顺序与输入一致
    const results = await batchWithChain(
      questions.map((item: string) => item.trim()),
      maxConcurrency,
    )

    res.json({
      code: 200,
      message: 'LangChain 批量调用成功',
      data: {
        results,
      },
    })
  } catch (error) {
    console.error('LangChain 批量调用失败：', error)

    res.status(500).json({
      code: 500,
      message: 'LangChain 批量调用失败',
    })
  }
}
