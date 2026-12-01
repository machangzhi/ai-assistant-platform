/**
 * ============================================================
 * 获取当前时间的工具（LangChain Tool）
 * ============================================================
 * 演示一个"无参数"工具的定义方式：
 * - schema 使用 z.object({})，表示该工具不需要任何入参；
 * - 模型在用户问"现在几点""今天几号"时会返回该工具的 tool_calls，args 为空对象；
 * - 工具内部用 Date / Intl 生成本地化时间，以 JSON 字符串返回，
 *   便于模型在第二轮调用中解析并组织自然语言回答。
 *
 * 与 calculator 工具的对比学习点：
 * - calculator 有入参，schema 描述了 a/b/operation 的类型与含义；
 * - 本工具无入参，schema 写成空对象，模型不会为它生成 args（或生成 {}）。
 */

import { tool } from '@langchain/core/tools'
import { z } from 'zod'

/**
 * 获取当前日期、时间与时区信息的工具。
 *
 * 执行函数无入参：schema 为 z.object({})，LangChain 校验时不期望任何字段。
 *
 * 返回值是一个 JSON 字符串，包含四个字段：
 * - date：中文格式的日期（年/月/日）
 * - time：中文格式的 24 小时制时间（时:分:秒）
 * - timestamp：ISO 8601 标准字符串（带时区偏移，便于跨系统对齐）
 * - timezone：运行环境的时区名，例如 "Asia/Shanghai"
 *
 * 为什么用 JSON 字符串而不是分别返回？
 * - 工具的输出会作为 ToolMessage.content 回传给模型，字符串是统一的格式；
 * - 模型擅长从 JSON 字符串中提取字段，比多个独立返回值更稳定。
 */
export const currentTimeTool = tool(
  async () => {
    // 取运行时的当前时刻
    const now = new Date()

    return JSON.stringify({
      // toLocaleDateString('zh-CN') 会输出类似 "2026/12/1" 的中文日期
      date: now.toLocaleDateString('zh-CN'),
      // hour12: false 强制 24 小时制，避免输出 "下午3:00:00" 这类带时段的文本
      time: now.toLocaleTimeString('zh-CN', {
        hour12: false,
      }),
      // ISO 字符串是国际标准格式，带毫秒与时区，方便排序与跨系统传输
      timestamp: now.toISOString(),
      // Intl.DateTimeFormat().resolvedOptions().timeZone 返回运行环境的 IANA 时区名
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  },
  {
    // 工具名是模型调用时使用的唯一标识，需与注册中心（tools/index.ts）中的条目一致
    name: 'get_current_time',
    // description 会展示给模型，越具体越能让模型在正确场景下选中它
    description: '获取当前日期、时间、时区信息。当用户询问现在几点、今天日期、当前时间时使用。',
    // 空 schema 表示无入参：模型不会生成 args，运行时也不会做参数校验
    schema: z.object({}),
  },
)
