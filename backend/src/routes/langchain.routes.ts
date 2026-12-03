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
 * - GET  /api/langchain/calculator-test                直接调用计算器工具自测
 * - POST /api/langchain/tool-calling-test              观察模型是否请求工具调用
 * - POST /api/langchain/execute-tool-test              手动执行模型请求的工具
 * - POST /api/langchain/tool-answer-test               执行工具并交还模型生成最终答案
 *
 * 路由层只负责"路径 -> 控制器"的映射，不编写参数校验或模型调用逻辑。
 */

import { Router } from 'express'
import * as langchainController from '../controllers/langchain.controller.js'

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

// 直接调用计算器工具自测：无请求体，验证工具计算逻辑与参数 Schema
router.get('/calculator-test', langchainController.calculatorTest)

// 观察模型的工具调用决策：body { question: string }，返回 content 与 toolCalls
router.post('/tool-calling-test', langchainController.toolCallingTest)

// 手动执行模型请求的工具：body { question: string }，返回工具执行明细
router.post('/execute-tool-test', langchainController.executeToolTest)

// 完整工具调用闭环：body { question: string }，执行工具后再由模型生成最终回答
router.post('/tool-answer-test', langchainController.toolAnswerTest)

// 导出路由模块
export default router
