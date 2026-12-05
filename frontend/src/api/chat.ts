/**
 * 聊天相关 API 封装
 * ------------------------------------------------------------
 * 统一收敛与后端的 HTTP 交互：
 * - 会话：列表 / 创建 / 改名 / 删除；
 * - 消息：按会话查询历史；
 * - 聊天：SSE 流式请求并逐段回调。
 *
 * 约定：
 * - 后端统一响应体为 { code, message, data }；
 * - 本文件对外返回 `data`，把 HTTP/业务细节挡在 API 层内；
 * - 后端字段是下划线命名（created_at），交由调用方按需转换。
 */
import type { AgentToolTrace } from '../types/chat'
/** 会话 DTO：后端返回的原始结构 */
export interface ConversationDTO {
  id: string
  title: string
  created_at: string
  updated_at: string
}

/** 后端统一响应体 */
interface ApiResponse<T> {
  code: number
  message: string
  data: T
}

/**
 * SSE 中每个 data 事件解析后的结构。
 *
 * 后端使用 type 区分事件：
 * - token：AI 文本增量，正文在 content；
 * - tool_trace：Agent 工具过程，详情在 data；
 * - 未带 type 但含 error：后端生成失败；
 * - 纯文本 [DONE] 不属于 JSON，会在 JSON.parse 前单独处理。
 */
interface StreamChunk {
  type?: 'token' | 'tool_trace'
  content?: string
  data?: AgentToolTrace
  error?: string
}

/** 流式聊天参数 */
interface StreamOptions {
  conversationId: string
  content: string
  signal?: AbortSignal

  // AI 文本增量回调：仅在收到 type: 'token' 事件时触发
  onMessage: (content: string) => void

  // Agent 工具追踪回调：收到 type: 'tool_trace' 时触发，可选，便于只关心正文的调用方复用
  onToolTrace?: (trace: AgentToolTrace) => void
}

/**
 * 获取会话列表
 * GET /api/conversations
 * @returns 会话数组（后端已按 updated_at 倒序）
 */
export async function getConversations() {
  const response = await fetch('/api/conversations')

  if (!response.ok) {
    throw new Error(`获取会话列表失败：HTTP ${response.status}`)
  }

  const result = (await response.json()) as ApiResponse<ConversationDTO[]>

  return result.data
}

/** 消息 DTO：后端返回的原始结构 */
export interface MessageDTO {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
  /** 该消息关联的工具调用记录；加载历史消息时由后端一并带回，前端据此展示执行过程 */
  toolTraces?: AgentToolTrace[]
}

/**
 * 获取指定会话的历史消息
 * GET /api/conversations/:id/messages
 * @returns 按时间正序排列的消息数组
 */
export async function getMessages(conversationId: string) {
  const response = await fetch(`/api/conversations/${conversationId}/messages`)

  if (!response.ok) {
    throw new Error('获取历史消息失败')
  }

  const result = (await response.json()) as ApiResponse<MessageDTO[]>

  return result.data
}

/**
 * 创建会话
 * POST /api/conversations
 * @param title 可选标题；不传时后端会使用默认标题
 */
export async function createConversation(title?: string) {
  const response = await fetch('/api/conversations', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  })

  if (!response.ok) {
    throw new Error(`创建会话失败：HTTP ${response.status}`)
  }

  const result = (await response.json()) as ApiResponse<ConversationDTO>

  return result.data
}

/**
 * 更新会话标题
 * PATCH /api/conversations/:id/title
 */
export async function renameConversation(conversationId: string, title: string) {
  const response = await fetch(`/api/conversations/${conversationId}/title`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  })

  if (!response.ok) {
    throw new Error('更新会话标题失败')
  }

  const result = (await response.json()) as ApiResponse<ConversationDTO>

  return result.data
}

/**
 * 删除会话
 * DELETE /api/conversations/:id
 */
export async function deleteConversation(id: string) {
  const response = await fetch(`/api/conversations/${id}`, {
    method: 'DELETE',
  })

  if (!response.ok) {
    throw new Error(`删除会话失败：HTTP ${response.status}`)
  }
}

/**
 * 流式聊天
 * POST /api/langchain/conversations/:id/chat/stream
 *
 * 当前请求已切换到 LangChain 版会话聊天接口；后端实现由手写 DeepSeek SSE
 * 改为 LCEL 流式链，但事件格式仍保持 data: {"content":"..."} 与 data: [DONE]，
 * 因此本文件原有的解析逻辑和 Pinia 调用方无需改变。
 *
 * 实现要点：
 * 1. 使用 fetch 读取 ReadableStream，而不是 EventSource
 *    （EventSource 只支持 GET，无法携带请求体与自定义头）；
 * 2. SSE 事件以空行 \n\n 分隔，需要自行解析；
 * 3. 网络分片可能与事件边界不一致，因此要用 buffer 缓存半截数据；
 * 4. 收到 [DONE] 标记说明生成结束；
 * 5. 通过 options.signal 支持"停止生成"。
 *
 * @param options.conversationId 会话 ID
 * @param options.content 本次用户输入
 * @param options.signal 取消信号（用户点击停止时触发 abort）
 * @param options.onMessage 每收到一段增量文本时的回调
 */
export async function streamChat(options: StreamOptions) {
  // 使用 LangChain 版会话流式接口；会话 ID 放在路径中，本次问题放在 JSON 请求体中。
  // signal 会直接传给 fetch，用户停止生成时浏览器会中断请求，后端随之 abort 模型流。
  const response = await fetch(
    `/api/langchain/conversations/${options.conversationId}/chat/stream`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 声明期望的响应类型为 SSE
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        content: options.content,
      }),
      signal: options.signal,
    },
  )

  if (!response.ok) {
    throw new Error(`请求失败：HTTP ${response.status}`)
  }

  // 流式响应必须可读
  if (!response.body) {
    throw new Error('浏览器不支持读取流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()

  // 缓存尚未构成完整事件的残余数据
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()

      if (done) break

      // stream: true 保证多字节字符（中文）跨分片时不被截断
      buffer += decoder.decode(value, { stream: true })
      buffer = buffer.replace(/\r\n/g, '\n')

      // 按空行切分事件；最后一段可能不完整，留回 buffer
      const events = buffer.split('\n\n')
      buffer = events.pop() ?? ''

      for (const event of events) {
        // 提取所有 data: 行并拼接
        const data = event
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n')

        if (!data) continue

        // 结束标记
        if (data === '[DONE]') return

        const chunk = JSON.parse(data) as StreamChunk

        // 按事件类型分发，避免把工具过程误拼进 AI 正文
        // 1. AI 文本增量事件
        if (chunk.type === 'token' && typeof chunk.content === 'string') {
          options.onMessage(chunk.content)
        }

        // 2. Agent 工具调用追踪事件
        if (chunk.type === 'tool_trace' && chunk.data) {
          options.onToolTrace?.(chunk.data)
        }

        // 3. 后端错误事件：转成异常抛出，让 Store 统一进入 error 状态并展示兜底提示
        if (chunk.error) {
          throw new Error(chunk.error)
        }
      }
    }
  } finally {
    // 释放读取锁，避免流未正常结束时的资源泄漏
    reader.releaseLock()
  }
}
