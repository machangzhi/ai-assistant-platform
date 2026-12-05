/**
 * 消息业务服务
 * ------------------------------------------------------------
 * 负责消息相关的业务校验与编排：
 * - 内容非空；
 * - 角色仅允许 user / assistant；
 * - 会话必须存在；
 * - 为消息生成唯一 ID 并落库。
 */

// 从 node:crypto 显式导入 randomUUID；也可直接使用全局 crypto.randomUUID()（Node 19+ 起为全局），
// 两者等价，这里采用显式导入以便在低版本 Node 下同样可用并获得清晰的类型提示。
import { randomUUID } from 'node:crypto'

import * as messageRepository from '../repositories/message.repository.js'
import * as conversationRepository from '../repositories/conversation.repository.js'
import * as messageToolTraceService from './messageToolTrace.service.js'

/** 允许写入数据库的消息角色 */
type MessageRole = 'user' | 'assistant'

/** 创建消息的入参结构 */
interface CreateMessageInput {
  conversationId: string
  role: MessageRole
  content: string
}

/**
 * 保存消息
 * @returns 已保存的消息对象（含生成的 id 与 created_at）
 * @throws 内容为空 / 角色非法 / 会话不存在
 */
export async function createMessage(input: CreateMessageInput) {
  const { conversationId, role, content } = input

  // 1. 校验消息内容
  if (!content.trim()) {
    throw new Error('消息内容不能为空')
  }

  // 2. 校验消息角色
  if (!['user', 'assistant'].includes(role)) {
    throw new Error('不支持的消息角色')
  }

  // 3. 检查会话是否存在（防止向不存在的会话写入孤儿消息）
  const conversation = await conversationRepository.findConversationById(conversationId)

  if (!conversation) {
    throw new Error('会话不存在')
  }

  // 4. 生成消息 ID
  const message = {
    id: randomUUID(),
    conversation_id: conversationId,
    role,
    content,
    created_at: new Date(),
  }

  // 5. 保存消息（仓储层会同时刷新所属会话的 updated_at）
  await messageRepository.createMessage(message)

  return message
}

/**
 * 获取会话消息（全量，按时间正序）
 * 同时加载每条消息关联的工具调用记录
 * @throws 会话不存在
 */
export async function getMessages(conversationId: string) {
  // 检查会话是否存在
  const conversation = await conversationRepository.findConversationById(conversationId)

  if (!conversation) {
    throw new Error('会话不存在')
  }

  // 查询会话全部消息
  const messages = await messageRepository.findMessagesByConversationId(conversationId)

  // 为每条消息加载工具调用记录
  const messagesWithToolTraces = await Promise.all(
    messages.map(async (message) => {
      const traces = await messageToolTraceService.getToolTracesByMessageId(message.id)

      return {
        ...message,
        // 数据库下划线字段 → 前端驼峰字段（call_id → callId 等），
        // 与前端 AgentToolTrace 类型保持一致；数据库的 NULL 用 ?? 转成 undefined，
        // 避免把 null 传给前端的可选字段
        toolTraces: traces.map((trace) => ({
          callId: trace.call_id,
          toolName: trace.tool_name,
          args: trace.args,
          status: trace.status,
          result: trace.result ?? undefined,
          error: trace.error ?? undefined,
          duration: trace.duration ?? undefined,
        })),
      }
    }),
  )

  return messagesWithToolTraces
}

/**
 * 清空会话消息
 * @returns true 表示执行完成（即使原本没有消息）
 * @throws 会话不存在
 */
export async function clearMessages(conversationId: string) {
  // 检查会话是否存在
  const conversation = await conversationRepository.findConversationById(conversationId)

  if (!conversation) {
    throw new Error('会话不存在')
  }

  await messageRepository.deleteMessagesByConversationId(conversationId)

  return true
}

/**
 * 获取最近 N 条消息（用于构建 AI 上下文）
 * @param conversationId 会话 ID
 * @param limit 默认 20 条，避免上下文过长导致 token 费用与延迟上升
 * @returns 按时间正序排列的消息数组
 * @throws 会话不存在
 */
export async function getRecentMessages(conversationId: string, limit: number = 20) {
  const conversation = await conversationRepository.findConversationById(conversationId)

  if (!conversation) {
    throw new Error('会话不存在')
  }

  return messageRepository.findRecentMessages(conversationId, limit)
}

/**
 * 更新指定消息的内容
 *
 * @param messageId 消息 ID
 * @param content 新的消息内容
 */
export async function updateMessageContent(messageId: string, content: string) {
  if (!messageId.trim()) {
    throw new Error('消息 ID 不能为空')
  }

  return messageRepository.updateMessageContent(messageId, content)
}

/**
 * 删除指定消息
 */
export async function deleteMessageById(messageId: string) {
  if (!messageId.trim()) {
    throw new Error('消息 ID 不能为空')
  }

  return messageRepository.deleteMessageById(messageId)
}
