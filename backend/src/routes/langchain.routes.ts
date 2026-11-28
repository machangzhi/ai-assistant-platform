/**
 * ============================================================
 * LangChain 测试路由
 * ============================================================
 * 该 router 在 app.ts 中挂载到 /api/langchain 前缀下，因此完整路径为：
 * - POST /api/langchain/test         单轮问答测试
 * - POST /api/langchain/chat-test    多轮对话测试（固定演示消息）
 * - POST /api/langchain/prompt-test  提示词模板测试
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

export default router
