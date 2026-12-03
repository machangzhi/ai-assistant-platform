/**
 * ============================================================
 * LangChain 测试控制器
 * ============================================================
 * 该文件提供用于学习/验证 LangChain 的 HTTP 接口：
 * 1. test：单轮问答，验证最基本的模型调用；
 * 2. chatTest：多轮对话，验证 System / Human / AI 消息上下文；
 * 3. promptTest：提示词模板，验证变量插值与角色定制；
 * 4. chainTest / streamTest / batchTest：验证 LCEL 的一次性、流式与批量调用；
 * 5. conversationChatTest：结合 MySQL 会话历史的非流式多轮对话；
 * 6. langChainConversationChatStream：结合 MySQL 会话历史的 SSE 流式对话；
 * 7. calculatorTest / toolCallingTest / executeToolTest / toolAnswerTest：
 *    验证 LangChain Tools 的工具定义、调用识别、手动执行与完整调用闭环。
 *
 * 与其他控制器保持一致：
 * - 负责读取和校验请求参数；
 * - 调用 AI 模型层，不直接编写模型请求细节；
 * - 返回统一结构 { code, message, data }；
 * - 捕获异常并返回 400/500，避免把内部错误堆栈暴露给客户端。
 */

import type { Request, Response } from 'express'
// 基础 / LCEL / 批量的模型调用能力
import {
  askWithLangChain,
  chatWithLangChain,
  askWithPromptTemplate,
  askWithChain,
  streamWithChain,
  batchWithChain,
  // 工具调用相关：分别对应"仅识别""只执行""执行后交还模型生成回答"三个学习阶段
  testToolCalling,
  executeToolCalls,
  executeToolAndGetAnswer,
} from '../ai/models/langchain.js'
// 非流式会话聊天直接复用该具名 Service；流式接口还负责会话存在性检查与历史持久化编排
import { chatWithConversationLangChain } from '../services/chat.service.js'
import * as conversationService from '../services/conversation.service.js'
import * as chatService from '../services/chat.service.js'
// 直接调用工具的自测函数，用于在接入模型前验证工具本身
import { testCalculator } from '../ai/tools/calculator.js'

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
/**
 * LangChain + MySQL 多轮对话测试（非流式）。
 *
 * 接口：POST /api/langchain/conversations/:id/chat
 * 路径参数：id 为会话 ID
 * 请求体：{ "content": "本次用户问题" }
 * 成功响应：{ code: 200, message: 'LangChain 多轮对话成功', data: { answer } }
 *
 * 完整流程由 chatWithConversationLangChain 编排：读取最近历史 -> 保存用户消息 ->
 * 调用 LangChain -> 保存 AI 回答。本控制器只负责校验参数与组织 HTTP 响应。
 *
 * @param req Express 请求对象，从 params 读取会话 ID、从 body 读取 content
 * @param res Express 响应对象
 */
export async function conversationChatTest(req: Request, res: Response) {
  try {
    const conversationId = req.params.id
    const { content } = req.body

    // 路径参数与消息内容均在进入 Service 前校验，避免无效输入触发数据库操作
    if (typeof conversationId !== 'string' || !conversationId.trim()) {
      res.status(400).json({
        code: 400,
        message: 'conversationId 无效',
      })
      return
    }

    if (typeof content !== 'string' || !content.trim()) {
      res.status(400).json({
        code: 400,
        message: 'content 不能为空',
      })
      return
    }

    const answer = await chatWithConversationLangChain(conversationId, content.trim())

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
 * LangChain + MySQL 多轮流式对话（SSE）。
 *
 * 接口：POST /api/langchain/conversations/:id/chat/stream
 * 路径参数：id 为会话 ID
 * 请求体：{ "content": "本次用户问题" }
 * 响应类型：text/event-stream
 *
 * 处理顺序：
 * 1. 先用普通 JSON 响应完成参数与会话存在性校验；
 * 2. 校验通过后再切换为 SSE 响应头，避免已写流之后又尝试返回 400/404 JSON；
 * 3. Agent 执行工具期间，Service 回调会推送 data: {"type":"tool_trace","data":{...}}，
 *    前端据此实时渲染工具状态卡片；
 * 4. 最终答案阶段，把每个文本片段写成 data: {"type":"token","content":"..."}；
 * 5. 正常完成写 data: [DONE]，异常写 data: {"error":"..."}；
 * 6. 客户端断开时通过 AbortController 取消模型流，Service 的 finally 会保存已生成内容。
 *
 * SSE 事件协议（前端按 type 分发）：
 * - tool_trace：工具调用过程，data 为 AgentToolTrace（running/success/error）；
 * - token：AI 最终答案的文本增量；
 * - error：后端生成失败提示；
 * - [DONE]：流式结束标记。
 *
 * @param req Express 请求对象，从 params 读取会话 ID、从 body 读取 content
 * @param res Express 响应对象（校验通过后切换为流式响应）
 */
export async function langChainConversationChatStream(req: Request, res: Response) {
  const conversationId = req.params.id
  // 使用可选链避免 body 缺失时直接读取 content 抛出异常
  const content = req.body?.content

  // 1. 参数校验：此阶段尚未设置 SSE 响应头，可以安全返回 JSON 错误
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    return res.status(400).json({
      code: 400,
      message: '会话 ID 不合法',
      data: null,
    })
  }

  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({
      code: 400,
      message: '消息内容不能为空',
      data: null,
    })
  }

  try {
    // 2. 开始流式生成前先检查会话是否存在，避免向无效会话写入消息
    const conversation = await conversationService.getConversationById(conversationId)

    if (!conversation) {
      return res.status(404).json({
        code: 404,
        message: '会话不存在',
        data: null,
      })
    }

    // 3. 创建取消控制器：客户端关闭页面或停止请求时，中止后续模型流读取
    const abortController = new AbortController()

    res.on('close', () => {
      // writableEnded 为 true 表示响应已正常结束，此时 close 不属于异常断开
      if (!res.writableEnded) {
        abortController.abort()
      }
    })

    // 4. 设置 SSE 响应头。X-Accel-Buffering: no 用于禁止 Nginx 等反向代理缓冲，
    // 确保每个 chunk 能尽快到达浏览器；flushHeaders 立即发送响应头建立流式连接
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')

    res.flushHeaders()

    // 5. 调用 LangChain 流式生成。Service 负责历史查询和消息落库，
    // 控制器只负责把文本片段转换为 SSE 事件
    try {
      for await (const chunk of chatService.chatWithConversationLangChainStream(
        conversationId,
        content,
        abortController.signal,
        (trace) => {
          // Agent 工具过程通过独立回调推送，而不是混入文本 chunk：
          // 这样前端可以把"工具卡片"和"AI 正文"分开渲染。
          // 同一次调用会推送 running 与 success/error 两条事件，前端负责按参数匹配更新。
          if (!res.destroyed && !res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({
                type: 'tool_trace',
                data: trace,
              })}\n\n`,
            )
          }
        },
      )) {
        if (res.destroyed) break

        // 发送 AI 文本增量；type: 'token' 与 tool_trace 区分，
        // JSON 序列化可避免内容中的换行、引号破坏 SSE 协议格式
        res.write(
          `data: ${JSON.stringify({
            type: 'token',
            content: chunk,
          })}\n\n`,
        )
      }

      // 仅在连接仍可用时写入结束标记并关闭响应
      if (!res.destroyed) {
        res.write('data: [DONE]\n\n')
        res.end()
      }
    } catch (error) {
      // 客户端主动取消导致的异常无需再写错误事件，Service 已在 finally 保留部分内容
      if (abortController.signal.aborted) {
        return
      }

      console.error('LangChain 流式对话失败：', error)

      // 非取消异常且连接仍可用时，以 SSE error 数据通知前端，再结束响应
      if (!res.destroyed && !res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({
            error: 'AI 生成失败，请稍后重试',
          })}\n\n`,
        )
        res.end()
      }
    }
  } catch (error) {
    // 外层 catch 主要处理会话查询等 SSE 建立前的异常，因此仍返回统一 JSON 错误体
    console.error('LangChain 会话检查失败：', error)

    return res.status(500).json({
      code: 500,
      message: '服务器内部错误',
      data: null,
    })
  }
}
/**
 * 测试计算器工具（直接调用，不经过模型）。
 *
 * 接口：GET /api/langchain/calculator-test
 * 请求体：无
 * 成功响应：{ code: 200, message: '计算器执行成功', data: { result } }
 *
 * 用途：在接入模型之前，先验证工具本身的计算逻辑与 Zod 参数校验是否正常。
 *
 * @param req Express 请求对象（当前接口无需读取参数）
 * @param res Express 响应对象
 */
export async function calculatorTest(req: Request, res: Response) {
  try {
    const result = await testCalculator()

    return res.json({
      code: 200,
      message: '计算器执行成功',
      data: {
        result,
      },
    })
  } catch (error) {
    console.error('计算器执行失败：', error)

    return res.status(500).json({
      code: 500,
      message: '计算器执行失败',
      data: null,
    })
  }
}
/**
 * 测试 AI 是否会识别并请求工具调用（不执行工具）。
 *
 * 接口：POST /api/langchain/tool-calling-test
 * 请求体：{ "question": "128 乘以 256 等于多少" }
 * 成功响应：{ code: 200, message: '工具调用识别成功', data: { content, toolCalls } }
 *
 * 观察重点：data.toolCalls 中是否出现 calculator 及其参数，
 * 用于验证 bindTools 后模型能否正确判断"该用哪个工具、传什么参数"。
 *
 * @param req Express 请求对象，从 body 读取 question
 * @param res Express 响应对象
 */
export async function toolCallingTest(req: Request, res: Response) {
  try {
    const { question } = req.body

    // 入参边界校验：必须是字符串且去除首尾空白后非空
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({
        code: 400,
        message: '问题不能为空',
        data: null,
      })
    }

    const result = await testToolCalling(question)

    return res.json({
      code: 200,
      message: '工具调用识别成功',
      data: result,
    })
  } catch (error) {
    console.error('工具调用识别失败：', error)

    return res.status(500).json({
      code: 500,
      message: '工具调用识别失败',
      data: null,
    })
  }
}
/**
 * 测试手动执行模型请求的工具调用（执行结果不回传模型）。
 *
 * 接口：POST /api/langchain/execute-tool-test
 * 请求体：{ "question": "128 乘以 256 等于多少" }
 * 成功响应：{ code: 200, message: '工具执行成功', data: { content, toolResults } }
 *
 * 与 toolAnswerTest 的区别：本接口只返回工具的执行明细，
 * 不会让模型基于结果组织自然语言回答。
 *
 * @param req Express 请求对象，从 body 读取 question
 * @param res Express 响应对象
 */
export async function executeToolTest(req: Request, res: Response) {
  try {
    const { question } = req.body

    // 与 toolCallingTest 使用同样的入参校验，保证两个学习接口行为一致
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({
        code: 400,
        message: '问题不能为空',
        data: null,
      })
    }

    const result = await executeToolCalls(question)

    return res.json({
      code: 200,
      message: '工具执行成功',
      data: result,
    })
  } catch (error) {
    console.error('工具执行失败：', error)

    return res.status(500).json({
      code: 500,
      message: '工具执行失败',
      data: null,
    })
  }
}
/**
 * 测试完整工具调用闭环：执行工具后把结果交还模型，生成最终回答。
 *
 * 接口：POST /api/langchain/tool-answer-test
 * 请求体：{ "question": "128 乘以 256 等于多少" }
 * 成功响应：{ code: 200, message: '工具调用成功', data: { answer, toolResults } }
 *
 * 完整链路：模型返回 tool_calls -> 执行工具 -> 封装 ToolMessage ->
 * 第二轮调用模型 -> 基于真实计算结果生成自然语言答案。
 *
 * @param req Express 请求对象，从 body 读取 question
 * @param res Express 响应对象
 */
export async function toolAnswerTest(req: Request, res: Response) {
  try {
    const { question } = req.body

    // 边界校验：避免把空问题交给模型，导致其直接请求工具或返回无意义内容
    if (!question) {
      res.status(400).json({
        code: 400,
        message: 'question 不能为空',
      })
      return
    }

    const result = await executeToolAndGetAnswer(question)

    res.json({
      code: 200,
      message: '工具调用成功',
      data: result,
    })
  } catch (error) {
    console.error('工具调用失败：', error)

    res.status(500).json({
      code: 500,
      message: '工具调用失败',
    })
  }
}
