/**
 * ============================================================
 * 工具注册中心
 * ============================================================
 * 统一收集项目内所有可供模型调用的 LangChain 工具，对外提供三种能力：
 * 1. tools：工具数组，传给 model.bindTools()，让模型知道有哪些工具可用；
 * 2. toolsMap：以工具名为键的 Map，用于在非 executeTool 路径下按名称拿到工具实例
 *    （例如需要直接拿到 ToolMessage 原始对象时）；
 * 3. executeTool(name, args)：统一的工具执行入口，内部按名称分发到具体工具，
 *    返回工具的字符串结果，是业务侧执行工具调用的推荐方式。
 *
 * 新增工具的标准步骤：
 * 1. 在 tools/ 目录下新建工具文件，用 tool() 定义；
 * 2. 在本文件顶部 import；
 * 3. 加入 tools 数组（让模型可见）；
 * 4. 在 executeTool 的 switch 中增加一个 case（让执行端能调用它）；
 * 5. toolsMap 会自动同步，无需手动维护。
 */

import { calculatorTool } from './calculator.js'
import { currentTimeTool } from './current-time.js'

// 注册所有可用工具；数组顺序不影响调用，模型按 name 选择
export const tools = [calculatorTool, currentTimeTool]

// 根据工具名称查找工具：key 为 tool.name，value 为工具实例本身。
// 这里去掉了之前的显式泛型参数，让 TypeScript 从 tools.map 的返回值自动推断类型，
// 写法更简洁；如需对 value 做强类型约束，可改回 new Map<string, (typeof tools)[number]>(...)
export const toolsMap = new Map(tools.map((item) => [item.name, item]))

/**
 * 统一工具执行入口：按工具名称分发并调用，返回工具的字符串结果。
 *
 * 为什么用 switch 而不是直接 toolsMap.get(name)?.invoke(args)？
 * - 不同工具的入参结构不同（calculator 需要 a/b/operation，currentTime 不需要），
 *   直接传 args 会丢失类型信息，且需要对每个工具做参数转换（如 Number()）；
 * - switch 把每个工具的参数适配逻辑集中在这里，调用方（如 executeToolAndGetAnswer）
 *   就不需要关心具体工具怎么调用，只传 name + 原始 args 即可；
 * - 未来新增工具只需加一个 case，扩展点清晰。
 *
 * 注意：invoke 返回的是 ToolMessage，其 content 已由工具实现转成字符串，
 * 这里直接 await 返回字符串结果，调用方再按需封装成 ToolMessage 回传模型。
 *
 * @param name 工具名称，来自模型返回的 tool_calls[].name
 * @param args 工具参数，来自模型返回的 tool_calls[].args（未经转换的原始值）
 * @returns 工具执行结果的字符串形式
 * @throws 找不到对应工具时抛错（用于捕捉模型幻觉出的工具名）
 */
export async function executeTool(name: string, args: Record<string, any>) {
  switch (name) {
    case calculatorTool.name:
      // 模型生成的 JSON 参数理论上已是数字，但兼容字符串场景，显式 Number() 转换
      return await calculatorTool.invoke({
        a: Number(args.a),
        b: Number(args.b),
        operation: args.operation,
      })

    case currentTimeTool.name:
      // 无参数工具：传空对象即可
      return await currentTimeTool.invoke({})

    default:
      // 模型可能幻觉出未注册的工具名，显式抛错便于排查
      throw new Error(`未找到工具：${name}`)
  }
}
