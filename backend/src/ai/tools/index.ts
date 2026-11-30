/**
 * ============================================================
 * 工具注册中心
 * ============================================================
 * 统一收集项目内所有可供模型调用的 LangChain 工具，对外提供两种形态：
 * 1. tools：数组形式，用于传给 model.bindTools()，让模型知道有哪些工具可用；
 * 2. toolsMap：以工具名为键的 Map，用于模型返回 tool_calls 后按名称找到对应工具执行。
 *
 * 新增工具时只需在 tools 数组中注册，toolsMap 会自动同步生成。
 */

import { calculatorTool } from './calculator.js'

// 注册所有可用工具；数组顺序不影响调用，模型按名称选择
export const tools = [calculatorTool]

// 根据工具名称查找工具：key 为 tool.name，value 为工具实例本身。
// 使用泛型 (typeof tools)[number] 保证 Map 中的值类型与注册的工具类型一致
export const toolsMap = new Map<string, (typeof tools)[number]>(
  tools.map((item) => [item.name, item]),
)
