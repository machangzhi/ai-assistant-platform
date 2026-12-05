/**
 * 聊天相关的类型定义
 * ------------------------------------------------------------
 * 这些类型是前端内部使用的视图模型（ViewModel），
 * 与后端返回的 DTO 字段命名不同（后端为下划线，前端为驼峰），
 * 转换工作统一放在 api/chat.ts 或 store 中完成。
 */

/** 消息角色：用户 / AI 助手 */
export type MessageRole = 'user' | 'assistant'
/**
 * Agent 工具调用追踪记录（与后端 AgentToolTrace 对应）。
 *
 * 后端会在同一次工具调用中推送 running、success/error 多个事件，
 * Store 负责把后续状态合并到已有记录，组件据此实时更新展示。
 */
export interface AgentToolTrace {
  /**
   * 工具调用唯一 ID，与后端 AgentToolTrace.callId 一一对应。
   * 同一次调用的 running 与 success/error 事件 callId 相同，
   * Store 据此合并到同一条记录，组件则用它作为列表 key。
   */
  callId: string
  /** 工具名称，例如 calculator、get_current_time */
  toolName: string
  /** 模型生成的调用参数，用于界面展示和问题排查 */
  args: Record<string, any>
  /** 执行状态：执行中 / 成功 / 失败 */
  status: 'running' | 'success' | 'error'
  /** 成功时的工具返回内容 */
  result?: string
  /** 失败时的错误信息 */
  error?: string
  /** 执行耗时（毫秒） */
  duration?: number
}

/** 单条聊天消息（前端视图模型） */
export interface ChatMessage {
  id: string
  role: MessageRole
  content: string

  // 是否处于加载中（AI 占位消息在流式返回期间为 true）
  loading?: boolean

  // Agent 工具调用记录：只保存在当前前端消息上，刷新后从数据库加载的历史消息不包含该过程
  toolTraces?: AgentToolTrace[]
}

/** 会话（前端视图模型） */
export interface Conversation {
  id: string
  title: string
  messages: ChatMessage[]
  // 创建时间（毫秒时间戳，便于排序与展示）
  createdAt: number
}

/**
 * AI 生成状态机
 * idle      空闲（未发起请求）
 * connecting 已发起请求，等待首个数据块
 * streaming 正在接收流式内容
 * completed 正常完成
 * stopped   用户主动停止
 * error     请求失败
 */
export type GenerationStatus =
  'idle' | 'connecting' | 'streaming' | 'completed' | 'stopped' | 'error'
