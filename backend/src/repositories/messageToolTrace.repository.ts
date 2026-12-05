/**
 * 工具调用记录数据仓储（Repository）
 * ------------------------------------------------------------
 * 负责 message_tool_traces 表的所有 SQL 操作：
 * - 新增工具调用记录；
 * - 更新工具调用执行状态；
 * - 按 AI 消息 ID 查询工具调用记录。
 */

import { pool } from '../config/database.js'

/**
 * 工具调用记录结构（与数据库字段对应）
 */
export interface MessageToolTrace {
  id: string
  message_id: string
  call_id: string
  tool_name: string
  args: Record<string, any>
  status: 'running' | 'success' | 'error'
  result?: string | null
  error?: string | null
  duration?: number | null
  created_at?: Date
}

/**
 * 新增工具调用记录
 *
 * 对应模型发起调用时的 running 事件，写入一条初始记录。
 * 其中 args（对象）会被 JSON.stringify 序列化后存入数据库。
 *
 * @param trace 工具调用记录（id 等字段由上层 service 填充后传入）
 */
export async function createToolTrace(trace: MessageToolTrace) {
  const sql = `
    INSERT INTO message_tool_traces (
      id,
      message_id,
      call_id,
      tool_name,
      args,
      status,
      result,
      error,
      duration
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `

  await pool.execute(sql, [
    trace.id,
    trace.message_id,
    trace.call_id,
    trace.tool_name,
    JSON.stringify(trace.args),
    trace.status,
    trace.result ?? null,
    trace.error ?? null,
    trace.duration ?? null,
  ])
}

/**
 * 更新工具调用记录
 *
 * 按 message_id + call_id 定位记录（同一次调用的两条事件共用此组合），
 * 更新执行状态、结果、错误信息和耗时。
 *
 * 注意参数顺序：函数签名里 messageId / callId 在前，但在 SQL 与
 * execute 数组里它们出现在最后（对应 WHERE 子句），必须逐位对齐，
 * 详见仓库 chat.ts 同类说明。
 *
 * @param messageId 所属 AI 消息 ID
 * @param callId 工具调用唯一 ID
 * @param trace.status 最新执行状态
 * @param trace.result 执行结果（成功时）；未提供则置 NULL
 * @param trace.error 错误信息（失败时）；未提供则置 NULL
 * @param trace.duration 执行耗时（毫秒）；未提供则置 NULL
 * @returns 数据库执行结果（ResultSetHeader，affectedRows 可判断是否命中）
 */
export async function updateToolTrace(
  messageId: string,
  callId: string,
  trace: {
    /** 最新执行状态 */
    status: 'running' | 'success' | 'error'
    /** 执行结果文本（成功时）；未提供则置 NULL */
    result?: string | null
    /** 错误信息文本（失败时）；未提供则置 NULL */
    error?: string | null
    /** 执行耗时（毫秒）；未提供则置 NULL */
    duration?: number | null
  },
) {
  const sql = `
    UPDATE message_tool_traces
    SET
      status = ?,
      result = ?,
      error = ?,
      duration = ?
    WHERE message_id = ?
      AND call_id = ?
  `

  const [result] = await pool.execute(sql, [
    trace.status,
    trace.result ?? null,
    trace.error ?? null,
    trace.duration ?? null,
    messageId,
    callId,
  ])

  return result
}

/**
 * 查询指定 AI 消息的全部工具调用记录
 *
 * 按创建时间升序排列，保证工具调用顺序稳定。
 */
export async function getToolTracesByMessageId(messageId: string) {
  const sql = `
    SELECT
      id,
      message_id,
      call_id,
      tool_name,
      args,
      status,
      result,
      error,
      duration,
      created_at
    FROM message_tool_traces
    WHERE message_id = ?
    ORDER BY created_at ASC, id ASC
  `

  const [rows] = await pool.execute(sql, [messageId])

  return rows as MessageToolTrace[]
}
