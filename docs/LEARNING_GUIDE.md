# AI Assistant Platform 学习笔记

> 面向「学习」而非「浏览」的项目导读。目标：把这份代码拆成一条由浅入深的学习路径，讲透几个硬骨头，并给出可动手的练习。
>
> 整理时间：2026-12

## 目录

- [一、项目是什么](#一项目是什么)
- [二、核心心智模型：演进史](#二核心心智模型演进史)
- [三、架构与分层](#三架构与分层)
- [四、三条学习路线](#四三条学习路线)
  - [路线 A：前后端分离 + 分层架构](#路线-a前后端分离--分层架构)
  - [路线 B：SSE 流式 + 前端状态管理](#路线-bsse-流式--前端状态管理)
  - [路线 C：LangChain + Agent 工具调用](#路线-clangchain--agent-工具调用)
- [五、四个必须啃下来的硬骨头](#五四个必须啃下来的硬骨头)
- [六、前端状态管理要点](#六前端状态管理要点)
- [七、动手练习](#七动手练习)
- [八、学习顺序建议](#八学习顺序建议)
- [九、常见坑与易错点](#九常见坑与易错点)

---

## 一、项目是什么

一个**前后端分离的 AI 聊天助手**学习/演示项目，核心能力是「多会话管理 + 持久化聊天 + SSE 流式输出 + Agent 工具调用」。后端对接 DeepSeek，通过 LangChain.js 实现了从「基础模型调用 → LCEL 链式/流式/批量 → 工具调用 → Agent 多轮循环」的完整学习路径。

| 维度   | 内容                                                       |
| ------ | ---------------------------------------------------------- |
| 后端   | Express 5 + TypeScript(ESM) + MySQL + DeepSeek + LangChain |
| 前端   | Vue 3 + Vite + Pinia + Element Plus                        |
| 工程化 | Prettier + Husky + lint-staged（根目录）                   |
| 特色   | 注释覆盖率极高，几乎每个设计决策都解释了「为什么」         |

**最大价值**：不是「用了什么技术」，而是**每个设计决策都有注释解释「为什么」**。读代码时先问自己「如果是我会怎么写」，再对照作者的实现和注释——差异就是你要学的东西。

---

## 二、核心心智模型：演进史

这个项目不是一次性写好的，而是从简单到复杂一步步长出来的。`git log` 就是最好的「课程表」：

```
3b78be5 前端聊天界面（markdown 渲染）
8ea564f markdown
d5e5032 会话本地持久化（localStorage）
d4ddc5e 会话落库 MySQL
385be39 ESM 修复（相对导入补 .js 后缀）
229b284 LangChain 模型调用
150f7ce LCEL 链式/流式/批量
48eeada LangChain + MySQL 会话历史
f3ac109 LangChain Tools 学习示例
dfe743d 获取当前时间工具 + 统一执行入口
56c39cc Agent 多轮工具调用 + 前端展示
1c02323 工具记录落库 + Token 裁剪
3e2d8eb callId 标识
9a1abe8 Agent 流式聚合改造
```

**一句话总结这条线**：先做「能聊天」→ 再做「记住对话」→ 再做「用上 LangChain」→ 最后做「让 AI 会调用工具（Agent）」。

**学习方法**：每阶段挑一个 commit 前后对比着看（`git show <hash>`），理解「为什么要有这一步变化」，比从头读文件收获大得多。

---

## 三、架构与分层

后端遵循 `routes → controllers → services → repositories` 四层：

```
routes/      仅做「路径 → 控制器」映射
controllers/ 解析入参、组织 HTTP 响应、错误映射
services/    业务编排与校验（不碰 res/req）
repositories/ 只写 SQL（预编译占位符，防注入）
ai/          models(deepseek/langchain)、tools、utils(tokenCounter)
config/      ai.config、database(连接池)
```

**统一约定**：

- 响应体 `{ code, message, data }` 贯穿始终。
- 数据库字段用下划线命名，前端视图模型用驼峰，转换在 api/store 层完成。
- 所有 SQL 用 `?` 占位符（预编译），防注入。

**⚠️ 一处刻意保留的反面教材**：[user.service.ts](../backend/src/services/user.service.ts) 是早期示例，直接内联 SQL、**未拆分 Repository 层**（其余模块都有），文件头注释也自认了这点。对比 user 模块和 message 模块，就能理解「为什么要分层」。

---

## 四、三条学习路线

### 路线 A：前后端分离 + 分层架构

**为什么先看 user 模块**：它是项目里最简单、最完整的「从请求到数据库」样本，而且有个刻意保留的反面教材。

推荐阅读顺序：

1. [user.routes.ts](../backend/src/routes/user.routes.ts) — 路由只做映射
2. [validate.middleware.ts](../backend/src/middlewares/validate.middleware.ts) — Zod 校验中间件（工厂函数模式）
3. [user.schema.ts](../backend/src/validators/user.schema.ts) — 声明式校验规则
4. [user.controller.ts](../backend/src/controllers/user.controller.ts) — 控制器组织响应
5. [user.service.ts](../backend/src/services/user.service.ts) — **注意：这里没有拆 Repository 层**

**学习要点**：

- **错误处理的两种风格**：user 用 `next(error)` 交给 [error.middleware.ts](../backend/src/middlewares/error.middleware.ts) 统一处理；conversation/message 用 try/catch 就地返回。对比理解两种风格的取舍。
- **分层边界**：Controller 不写 SQL，Repository 不做业务判断。

**动手验证**：`GET /api/users`、`POST /api/users`（观察 Zod 校验失败时的 400 响应格式）。

---

### 路线 B：SSE 流式 + 前端状态管理

这是项目的**主战场**，也是技术含量最高的部分。顺着「一次请求的完整生命周期」读：

**第 1 步 — 前端发起请求**

- [ChatInput.vue](../frontend/src/components/ChatInput.vue) → [chat.ts store](../frontend/src/stores/chat.ts) 的 `sendMessage()`（第 259 行起）
- 关键点：前端只发 `content`，历史上下文由后端自己读——「无状态前端 + 服务端上下文」的典型设计。

**第 2 步 — 后端接收并流式返回**

- [langchain.controller.ts](../backend/src/controllers/langchain.controller.ts) 的 `langChainConversationChatStream`（第 442 行起）
- **重点**：为什么「先做参数校验（JSON 响应），再切换成 SSE 头」——因为一旦写了流式头，就不能再返回 JSON 错误码了。

**第 3 步 — 业务编排**

- [chat.service.ts](../backend/src/services/chat.service.ts) 的 `chatWithConversationLangChainStream`（第 240 行起）
- **重点**：先读历史 → 保存用户消息 → 创建「正在生成…」占位消息 → 流式累积 → finally 里更新占位消息为最终内容。这个「占位 + 事后回填」是流式落库的标准套路。

**第 4 步 — 前端解析 SSE**

- [api/chat.ts](../frontend/src/api/chat.ts) 的 `streamChat`（第 184 行起）

**动手验证**：启动后问一句「128 乘以 256 等于多少」，打开浏览器 Network 观察：

1. `text/event-stream` 的逐帧内容；
2. `type: 'token'`（正文）和 `type: 'tool_trace'`（工具过程）两种事件如何被前端分开渲染。

---

### 路线 C：LangChain + Agent 工具调用

这是项目**最核心、注释最详尽**的部分，最近几个 commit 重点打磨的地方。同样按演进顺序读：

1. [langchain.ts](../backend/src/ai/models/langchain.ts) **前半部分**（第 1–393 行）：从 `askWithLangChain`（直接调）→ `chatWithHistory`（多轮）→ `streamWithChain`（LCEL 流式）。**函数名就是学习阶梯**。

2. [calculator.ts](../backend/src/ai/tools/calculator.ts) + [current-time.ts](../backend/src/ai/tools/current-time.ts)：理解「工具 = 执行函数 + 元信息（name/description/Zod schema）」。`description` 写得好不好，直接决定模型会不会选这个工具。

3. [tools/index.ts](../backend/src/ai/tools/index.ts)：**统一执行入口**。理解为什么用 `switch` 而不是 `toolsMap.get(name).invoke(args)`——不同工具入参结构不同，需要集中做参数适配。

4. [langchain.ts](../backend/src/ai/models/langchain.ts) **后半部分**（第 394 行起）：`testToolCalling` → `executeToolCalls` → `executeToolAndGetAnswer` → **`streamAgentWithHistory`**（第 636 行起）。从「识别工具」到「执行工具」到「多轮 Agent 循环」的完整进化链。

---

## 五、四个必须啃下来的硬骨头

### 硬骨头 1：SSE 解析的 buffer 缓冲

**问题**：网络分片不保证按事件边界切分，一个 SSE 事件可能被拆到多次 `read()` 里。

**解法**（[前端](../frontend/src/api/chat.ts:218) 和 [后端 deepseek.ts](../backend/src/ai/models/deepseek.ts:140) 逻辑一致）：

```
buffer 累积 → 按 \n\n 切分 → 最后一段（可能不完整）留回 buffer → 循环
```

**关键细节**：`decoder.decode(value, { stream: true })` 的 `stream:true` 保证多字节字符（中文）跨分片时不被截断——初学者最容易踩的坑。

**怎么学**：在两个文件里分别找到 buffer 逻辑，对比着读，它们几乎**一模一样**——这是「协议两端对称实现」的经典案例。

---

### 硬骨头 2：Agent 多轮工具调用循环

**问题**：模型可能不只调用一次工具（先查时间、再算日子），也可能边思考边回答。

**解法**（[streamAgentWithHistory](../backend/src/ai/models/langchain.ts:636)）：

```
循环（最多 5 轮）：
  1. modelWithTools.stream(messages) 边收边发，同时 concat 聚合
  2. 聚合出 tool_calls？
     有 → 执行工具，ToolMessage 回填，进入下一轮
     无 → 说明已是最终答案，return
```

**三个精妙设计**（都是踩坑后的修正）：

1. **决策阶段也用 stream 而非 invoke**：invoke 要等全部生成完，等待期间前端没输出；stream 既能实时发文本，又能 concat 聚合出 tool_calls，一次调用两用。
2. **最终答案不能 yield 两次**：文本已经在 `for await` 里 yield 过了，若聚合结果无 tool_calls 再 yield 一次，前端按增量追加就会**重复显示**——这正是 commit `9a1abe8` 修的 bug，看那个 commit 的 diff 会非常有收获。
3. **`MAX_ITERATIONS = 5`**：防止模型陷入无限工具调用耗尽资源。

---

### 硬骨头 3：工具记录落库的顺序保证

**问题**：同一次工具调用会产生 `running` → `success/error` 两个事件，它们是异步回调，**必须保证 running 的 INSERT 先落库，否则 UPDATE 找不到记录**（affectedRows=0，结果静默丢失）。

**解法**（[chat.service.ts:294](../backend/src/services/chat.service.ts:294)）：

```
Map<callId, Promise>  ——  对同一 callId 串行排队
  running 事件 → INSERT
  success 事件 → .then(上次的 Promise).then(UPDATE)
不同 callId 之间仍可并发
```

**学习价值**：这是「用 Promise 链实现异步顺序控制」的实战案例，比看任何教程都直观。

---

### 硬骨头 4：Token 预算裁剪

**问题**：对话历史越来越长，会超出模型窗口。

**解法**（[tokenCounter.ts:91](../backend/src/ai/utils/tokenCounter.ts:91)）：

- 先按条数粗筛（最近 20 条），再按 Token 精筛（预算 2000）。
- **按「完整对话轮次」裁剪**：宁可少留一轮，也不把一轮问答拆断。

**学习价值**：`cl100k_base` 编码器对 DeepSeek 只是**近似**估算（注释里明确写了），理解「工程上的近似是允许的」这个思维。

---

## 六、前端状态管理要点

[chat.ts store](../frontend/src/stores/chat.ts) 是前端的大脑，重点看两个函数：

1. **`sendMessage`**（第 259 行起）：完整状态机 `connecting → streaming → completed/stopped/error`。注意「占位消息 + 流式追加」如何用 `reactiveAssistantMessage` 变量追踪。

2. **工具卡片合并**（第 340 行起）：同一次工具调用的 `running` 和 `success` 事件 `callId` 相同，前端按 `callId` 查找——找到就**替换**，找不到才新增。这和后端落库的「先 INSERT 后 UPDATE」是**同一个问题的两端**，对比着看非常有意思。

---

## 七、动手练习

从易到难，强烈建议动手做：

1. **（入门）改提示词**：改 [chat.service.ts](../backend/src/services/chat.service.ts) 里的 `systemMessage`，观察回答变化。→ 理解 system prompt 的作用。

2. **（入门）新增一个「掷骰子」工具**：照着 [calculator.ts](../backend/src/ai/tools/calculator.ts) 的模板，在 [tools/index.ts](../backend/src/ai/tools/index.ts) 注册。→ 亲手走一遍「新增工具」的完整流程（定义 → import → 加入 tools 数组 → switch 加 case）。

3. **（进阶）复现「答案重复输出」bug**：`git show 9a1abe8` 看这个 commit 改了什么，理解为什么之前会重复。→ 这是最有价值的一课。

4. **（进阶）搞懂 `LIMIT ?` 的坑**：README 提到 `mysqld_stmt_execute` 报错，去看 [message.repository.ts:101](../backend/src/repositories/message.repository.ts:101) 的 `safeLimit` 处理。→ 理解 MySQL 预编译对参数类型的敏感。

5. **（挑战）给前端加「重新生成」按钮**：复用现有的 `streamChat` 和状态管理，对同一条用户消息重新生成回答。→ 检验你是否真正理解了整条链路。

---

## 八、学习顺序建议

```
第 1 天：跑起来 + 用户模块（理解分层）
第 2 天：聊天主链路（SSE + 前端状态）
第 3 天：LangChain 基础（函数名就是阶梯）
第 4 天：工具调用 + Agent 循环（最硬的部分）
第 5 天：落库顺序 + Token 裁剪（异步与上下文工程）
第 6 天：动手练习（加工具、加按钮）
```

---

## 九、常见坑与易错点

| 坑                       | 说明                                    | 出处                                                                               |
| ------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------- |
| 端口不一致               | 前端代理目标 `3001`，后端默认 `3000`    | [vite.config.ts](../frontend/vite.config.ts)                                       |
| ESM 相对导入缺 `.js`     | 运行时报 `ERR_MODULE_NOT_FOUND`         | 全项目统一约定                                                                     |
| `LIMIT ?` 预编译报错     | `mysqld_stmt_execute`，需夹紧为整数     | [message.repository.ts:101](../backend/src/repositories/message.repository.ts:101) |
| 中文乱码                 | 数据库/表须 `utf8mb4`，连接池已显式设置 | [database.ts](../backend/src/config/database.ts)                                   |
| SSE 头已发不能再改状态码 | 先校验参数，再切换流式头                | [langchain.controller.ts](../backend/src/controllers/langchain.controller.ts)      |
| 停止生成丢半截回答       | 靠 `finally` 落库已生成内容             | [chat.service.ts](../backend/src/services/chat.service.ts)                         |

---

## 附：项目已知改进点（进阶思考）

学完后可以思考这些「为什么作者没做 / 留了空」：

1. 无鉴权 + CORS 全开——学习场景可接受，生产必须加白名单和鉴权。
2. 两套并行聊天实现（手写 `deepseek.ts` vs `langchain.ts`）——维护负担，可收敛。
3. `user` 模块未拆 Repository 层——分层不一致。
4. `systemMessage` 在两处重复定义——应抽成单例。
5. 消息加载存在 N+1 查询——规模大时改一次 `IN` 查询。
6. 项目没有任何自动化测试——可补测试作为练习。

这些「留白」本身也是学习素材：先想清楚每个问题该怎么解决，再动手改，就是最好的进阶练习。
