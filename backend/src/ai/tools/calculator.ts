/**
 * ============================================================
 * 计算器工具（LangChain Tool）
 * ============================================================
 * 该文件演示如何用 LangChain 的 `tool()` 定义一个可被模型调用的工具：
 * 1. 第一个参数是工具的真实执行函数，负责具体的业务计算；
 * 2. 第二个参数是工具元信息，包括名称、描述和参数 Schema。
 *
 * 关键点：
 * - schema 使用 Zod 定义参数结构，LangChain 会把它转换成 JSON Schema 一并
 *   发送给模型，模型据此生成结构化的 tool_calls 参数；
 * - description 与各字段的 describe() 会直接影响模型的调用判断，
 *   描述越清楚，模型越容易在合适的场景选择该工具。
 */

import { tool } from '@langchain/core/tools'
import { z } from 'zod'

/**
 * 计算器工具：对两个数字执行加、减、乘、除。
 *
 * 执行函数入参由 LangChain 根据 schema 解析并校验：
 * - a、b：数字类型，若模型传入字符串会自动按 schema 规则处理；
 * - operation：枚举值，只能是 add / subtract / multiply / divide 之一。
 *
 * 返回值约定为字符串：LangChain 工具的输出最终会作为 ToolMessage 的 content
 * 回传给模型，字符串是最通用、最容易被模型理解的格式。
 */
export const calculatorTool = tool(
  async ({ a, b, operation }) => {
    // 根据 operation 枚举分发到对应运算；result 保存数值结果
    let result: number

    switch (operation) {
      case 'add':
        result = a + b
        break

      case 'subtract':
        result = a - b
        break

      case 'multiply':
        result = a * b
        break

      case 'divide':
        // 除零在 JavaScript 中会得到 Infinity，这里主动抛错让模型知道计算失败
        if (b === 0) {
          throw new Error('除数不能为零')
        }
        result = a / b
        break

      default:
        // 正常情况下 schema 的 z.enum 已拦住非法值，这里是类型收窄后的兜底
        throw new Error('不支持的计算操作')
    }

    // 统一转成字符串返回，便于封装成 ToolMessage
    return String(result)
  },
  {
    // name 是模型调用工具时使用的唯一标识，需与 toolsMap 的键保持一致
    name: 'calculator',
    // description 会展示给模型，用于判断"什么时候该用这个工具"
    description: '执行两个数字的加减乘除运算',
    // 参数 Schema：既是给模型看的工具说明，也是运行时参数校验规则
    schema: z.object({
      a: z.number().describe('第一个数字'),
      b: z.number().describe('第二个数字'),
      operation: z.enum(['add', 'subtract', 'multiply', 'divide']).describe('运算类型'),
    }),
  },
)

/**
 * 直接调用计算器工具进行自测（不经过模型）。
 *
 * 用途：验证工具本身的计算逻辑与 schema 校验是否正常，
 * 便于在接入模型前先排除工具实现层面的问题。
 *
 * @returns 工具执行结果（字符串形式的数值）
 */
export async function testCalculator() {
  const result = await calculatorTool.invoke({
    a: 128,
    b: 256,
    operation: 'multiply',
  })

  return result
}
