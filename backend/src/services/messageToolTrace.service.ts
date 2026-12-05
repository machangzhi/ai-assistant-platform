/**
 * 工具调用记录业务服务
 * ------------------------------------------------------------
 * 负责工具调用记录的业务处理：
 * - 创建工具调用记录；
 * - 更新工具调用执行结果；
 * - 查询指定 AI 消息的工具调用记录。
 */

import { randomUUID } from 'node:crypto'
import * as toolTraceRepository from '../repositories/messageToolTrace.repository.js'
import type { MessageToolTrace } from '../repositories/messageToolTrace.repository.js'

/**
 * 创建工具调用记录
 *
 * 对应模型发起调用时的 running 事件：由本层生成 id（UUID），
 * created_at 则由数据库默认值填充。
 *
 * @param input 工具调用记录，省略 id 和 created_at（分别由本层与数据库自动生成）
 * @returns 写入数据库后的完整记录（含生成的 id）
 */
export async function createToolTrace(input: Omit<MessageToolTrace, 'id' | 'created_at'>) {
  const trace: MessageToolTrace = {
    ...input,
    id: randomUUID(),
  }

  await toolTraceRepository.createToolTrace(trace)

  return trace
}

/**
 * 更新工具调用执行结果
 *
 * 按 message_id + call_id 定位到同一次调用，更新其状态 / 结果 / 错误 / 耗时，
 * 对应 running 之后到来的 success 或 error 事件。
 *
 * @param messageId 所属 AI 消息 ID
 * @param callId 工具调用唯一 ID（模型返回的 tool_call_id）
 * @param input.status 最新状态：success 或 error
 * @param input.result 执行结果（成功时），可选
 * @param input.error 错误信息（失败时），可选
 * @param input.duration 执行耗时（毫秒），可选
 * @returns 数据库执行结果（affectedRows 可判断是否命中记录）
 */
export async function updateToolTrace(
  messageId: string,
  callId: string,
  input: {
    status: 'running' | 'success' | 'error'
    result?: string | null
    error?: string | null
    duration?: number | null
  },
) {
  if (!messageId.trim() || !callId.trim()) {
    throw new Error('消息 ID 和工具调用 ID 不能为空')
  }

  return toolTraceRepository.updateToolTrace(messageId, callId, input)
}

/**
 * 查询指定 AI 消息的全部工具调用记录
 *
 * 用于加载历史消息时，把该条 AI 消息关联的工具调用过程一并取回，
 * 供前端展示「先调用工具、再生成回答」的执行卡片。
 *
 * @param messageId AI 消息 ID
 * @returns 工具调用记录数组（按创建时间升序）
 */
export async function getToolTracesByMessageId(messageId: string) {
  if (!messageId.trim()) {
    throw new Error('消息 ID 不能为空')
  }

  return toolTraceRepository.getToolTracesByMessageId(messageId)
}
