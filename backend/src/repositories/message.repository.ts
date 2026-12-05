/**
 * 消息数据仓储（Repository）
 * ------------------------------------------------------------
 * 负责 messages 表的所有 SQL 操作：
 * - 新增消息；
 * - 按会话查询消息；
 * - 清空会话消息；
 * - 查询最近 N 条消息（供 AI 上下文使用）。
 *
 * 与会话表的关系：每条消息通过 conversation_id 归属于某个会话。
 */

import { pool } from '../config/database.js'

/**
 * 消息表记录结构（与数据库字段一一对应）
 */
export interface Message {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  created_at: Date
}

/**
 * 保存消息
 * 写入消息后同步更新所属会话的 updated_at，
 * 这样"最近发过消息的会话"会排在会话列表最前面。
 *
 * @param message 完整消息对象（id 由调用方生成）
 */
export async function createMessage(message: Message) {
  const sql = `
    INSERT INTO messages (
      id,
      conversation_id,
      role,
      content
    )
    VALUES (?, ?, ?, ?)
  `

  await pool.execute(sql, [message.id, message.conversation_id, message.role, message.content])

  // 刷新会话更新时间（用于会话列表排序）
  await pool.execute(`UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [
    message.conversation_id,
  ])
}

/**
 * 查询指定会话的全部消息
 * 使用 created_at 升序；当时间精度相同（同一毫秒写入）时，
 * 再用 id 升序保证顺序稳定、可复现。
 */
export async function findMessagesByConversationId(conversationId: string) {
  const sql = `
    SELECT
      id,
      conversation_id,
      role,
      content,
      created_at,
      sequence_id
    FROM messages
    WHERE conversation_id = ?
    -- 用自增 sequence_id 排序而非 created_at：同一毫秒插入的多条消息，
    -- created_at 可能相同导致顺序不确定，sequence_id 能保证严格的插入顺序
    ORDER BY sequence_id ASC
  `

  const [rows] = await pool.execute(sql, [conversationId])

  return rows as Message[]
}

/**
 * 删除指定会话的全部消息
 * @returns 原始执行结果（affectedRows 表示删除条数）
 */
export async function deleteMessagesByConversationId(conversationId: string) {
  const sql = `
    DELETE FROM messages
    WHERE conversation_id = ?
  `

  const [result] = await pool.execute(sql, [conversationId])

  return result
}

/**
 * 查询最近 N 条消息
 * 先按 sequence_id 倒序获取最新 N 条，
 * 再翻转为正序，保证对话上下文顺序正确。
 *
 * @param conversationId 会话 ID
 * @param limit 取多少条，默认 20
 */
export async function findRecentMessages(conversationId: string, limit: number = 20) {
  // 夹紧 limit 到 [1, 100]，并用 Math.floor 转成整数：
  // 一是防止非法值（负数、0、超大数）拖垮查询；
  // 二是 MySQL 预编译对 LIMIT ? 的参数类型较敏感，传整数可规避
  // "Incorrect arguments to mysqld_stmt_execute" 报错
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 100))

  const sql = `
    SELECT
      id,
      conversation_id,
      role,
      content,
      created_at,
      sequence_id
    FROM messages
    WHERE conversation_id = ?
    ORDER BY sequence_id DESC
    LIMIT ?
  `

  const [rows] = await pool.execute(sql, [conversationId, safeLimit])

  // 最新消息在前，翻转后恢复正序
  return (rows as Message[]).reverse()
}

/**
 * 更新指定消息的内容
 *
 * 用于 Agent 流式生成过程中：
 * 先创建空的 assistant 消息，
 * 等生成完成后再更新最终内容。
 *
 * @param messageId 消息 ID
 * @param content 最新消息内容
 */
export async function updateMessageContent(messageId: string, content: string) {
  const sql = `
    UPDATE messages
    SET content = ?
    WHERE id = ?
  `

  const [result] = await pool.execute(sql, [content, messageId])

  return result
}

/**
 * 删除指定消息
 *
 * 删除消息时，关联的工具调用记录由数据库外键级联删除。
 */
export async function deleteMessageById(messageId: string) {
  const sql = `
    DELETE FROM messages
    WHERE id = ?
  `

  const [result] = await pool.execute(sql, [messageId])

  return result
}
