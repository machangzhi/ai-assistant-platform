/**
 * ============================================================
 * LangChain 测试路由
 * ============================================================
 * 该 router 在 app.ts 中挂载到 /api/langchain 前缀下，因此完整路径为：
 * - POST /api/langchain/test          单轮问答测试
 * - POST /api/langchain/chat-test     多轮对话测试（固定演示消息）
 * - POST /api/langchain/prompt-test   提示词模板测试
 * - POST /api/langchain/chain-test    LCEL 链式一次性调用测试
 * - POST /api/langchain/stream-test   LCEL 流式输出测试（SSE）
 * - POST /api/langchain/batch-test    LCEL 批量并发调用测试
 * - POST /api/langchain/conversations/:id/chat         带 MySQL 历史的多轮对话
 * - POST /api/langchain/conversations/:id/chat/stream  带 MySQL 历史的流式对话
 *
 * 路由层只负责"路径 -> 控制器"的映射，不编写参数校验或模型调用逻辑。
 */

import { Router } from 'express'
import * as langchainController from '../controllers/langchain.controller'

const router = Router()

// 单轮问答：body { prompt: string }
router.post('/test', langchainController.test)

// 多轮对话：无需 body，使用内置的 Vue 问答上下文
router.post('/chat-test', langchainController.chatTest)

// 提示词模板：body { question: string, role?: string }
router.post('/prompt-test', langchainController.promptTest)

// LCEL 链式一次性调用：body { question: string, role?: string }
router.post('/chain-test', langchainController.chainTest)

// LCEL 流式输出（SSE）：body { question: string, role?: string }，返回 text/event-stream
router.post('/stream-test', langchainController.streamTest)

// LCEL 批量并发调用：body { questions: string[] }，长度限制 1-10
router.post('/batch-test', langchainController.batchTest)

// 带会话历史的非流式对话：body { content: string }，完整回答生成后一次返回并落库
router.post('/conversations/:id/chat', langchainController.conversationChatTest)

// 带会话历史的流式对话：body { content: string }，返回 SSE，支持客户端断开时取消生成
router.post('/conversations/:id/chat/stream', langchainController.langChainConversationChatStream)

export default router
