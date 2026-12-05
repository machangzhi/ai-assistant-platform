/**
 * Token 计数与预算裁剪工具
 * ------------------------------------------------------------
 * 职责：
 * 1. 估算一段文本 / 一组消息占用的 Token 数（基于 js-tiktoken）；
 * 2. 历史消息超长时，按「完整对话轮次」裁剪到指定 Token 预算内。
 *
 * 在分层架构中的位置：被 ai/models 层（如 langchain.ts）调用，
 * 在调用模型前压缩上下文，避免超出模型的上下文窗口。
 *
 * 注意：当前使用 gpt-4 对应的 cl100k_base 编码器，对 DeepSeek 等
 * 模型只能近似估算，不保证与服务端计费完全一致。
 */
import { encodingForModel } from 'js-tiktoken'

/**
 * Token 编码器
 *
 * cl100k_base 是通用编码器。
 * 对 DeepSeek 等模型只能作为近似估算，
 * 不保证与服务端实际 Token 计费完全一致。
 */
const encoder = encodingForModel('gpt-4')
/**
 * Token 预算裁剪结果
 */
export interface TokenBudgetResult<T> {
  /** 裁剪后保留的消息 */
  messages: T[]

  /** 裁剪后实际使用的 Token 数 */
  usedTokens: number

  /** 原始消息数量 */
  totalMessages: number

  /** 被跳过的消息数量 */
  skippedMessages: number

  /** 原始消息估算 Token 数 */
  originalTokens: number
}
/**
 * 计算单条文本的 Token 数量
 * @param text 待统计的文本
 * @returns Token 数；空文本返回 0
 */
export function countTokens(text: string): number {
  if (!text) {
    return 0
  }

  return encoder.encode(text).length
}

/**
 * 计算多条消息的 Token 总数
 *
 * 这里额外给每条消息预留 4 个 Token，
 * 粗略覆盖消息角色和消息结构开销（与 OpenAI 官方估算口径接近）。
 *
 * @param messages 消息数组，每条需含 role 和 content
 * @returns 所有消息的 Token 总数（含每条 4 个结构开销）
 */
export function countMessagesTokens(
  messages: Array<{
    role: string
    content: string
  }>,
): number {
  return messages.reduce((total, message) => {
    const contentTokens = countTokens(message.content)

    return total + contentTokens + 4
  }, 0)
}

/**
 * 根据 Token 预算裁剪消息
 *
 * 按完整对话轮次裁剪：
 * - 一轮从 user 消息开始
 * - 到下一条 user 消息之前结束
 * - 从最新轮次向前保留
 * - 不拆分对话轮次（宁可少留一轮，也不把一轮拆断）
 *
 * @param messages 原始消息（按时间正序），每条需含 role 和 content
 * @param maxTokens Token 预算上限；<= 0 时直接返回空结果
 * @returns 裁剪结果，含保留消息与各项统计（保留数、跳过数、原始 Token 等）
 */
export function trimMessagesByTokenBudget<
  T extends {
    role: string
    content: string
  },
>(messages: T[], maxTokens: number): TokenBudgetResult<T> {
  const originalTokens = countMessagesTokens(messages)

  // 无效预算直接返回空结果
  if (maxTokens <= 0) {
    return {
      messages: [],
      usedTokens: 0,
      totalMessages: messages.length,
      skippedMessages: messages.length,
      originalTokens,
    }
  }

  // 将消息按 user 消息划分为对话轮次：
  // 遇到 user 就开启新一轮，其后的 assistant 归入本轮；
  // 开头若不是 user（异常数据）会被忽略——currentRound 为空时非 user 消息不入轮。
  const rounds: T[][] = []
  let currentRound: T[] = []

  for (const message of messages) {
    if (message.role === 'user') {
      if (currentRound.length > 0) {
        rounds.push(currentRound)
      }

      currentRound = [message]
    } else if (currentRound.length > 0) {
      currentRound.push(message)
    }
  }

  if (currentRound.length > 0) {
    rounds.push(currentRound)
  }

  // 从最新轮次开始保留
  const result: T[] = []
  let usedTokens = 0

  for (let i = rounds.length - 1; i >= 0; i--) {
    const round = rounds[i]
    const roundTokens = countMessagesTokens(round)

    // 完整轮次放不下，就停止
    if (usedTokens + roundTokens > maxTokens) {
      break
    }

    // unshift 把轮次插到结果头部：因为我们从最新轮倒着收集，
    // 这样最终 result 仍保持时间正序，可直接作为对话上下文传给模型
    result.unshift(...round)
    usedTokens += roundTokens
  }

  return {
    messages: result,
    usedTokens,
    totalMessages: messages.length,
    skippedMessages: messages.length - result.length,
    originalTokens,
  }
}
/**
 * Token 预算裁剪的调试测试（非生产逻辑）
 *
 * 在 langchain.ts 模块加载时被调用，会在服务启动时向控制台打印
 * 一次裁剪结果，便于学习时直观验证 trimMessagesByTokenBudget 的行为。
 * 预算设为 60 是为了演示「只保留最近一两轮」的裁剪效果。
 *
 * ⚠️ 生产部署前应删除 langchain.ts 末尾对本函数的调用，
 * 避免服务启动时产生无意义的控制台输出。
 */
export function testTokenBudget() {
  const messages = [
    { role: 'user', content: '你好' },
    { role: 'assistant', content: '你好！有什么可以帮你？' },

    { role: 'user', content: '什么是 Agent？' },
    { role: 'assistant', content: 'Agent 是能够自主调用工具完成任务的 AI 系统。' },

    { role: 'user', content: '请详细介绍一下 LangChain。' },
    { role: 'assistant', content: 'LangChain 是一个用于开发大语言模型应用的框架。' },
  ]

  const result = trimMessagesByTokenBudget(messages, 60)

  console.log('\n========== Token 预算测试 ==========')
  console.log('原始消息数量：', result.totalMessages)
  console.log('原始 Token：', result.originalTokens)
  console.log('保留消息数量：', result.messages.length)
  console.log('保留 Token：', result.usedTokens)
  console.log('跳过消息数量：', result.skippedMessages)
  console.log('裁剪后消息：', result.messages)
  console.log('====================================\n')
}
