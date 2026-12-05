<script setup lang="ts">
/**
 * 聊天主区域
 * ------------------------------------------------------------
 * 负责：
 * - 没有会话时展示欢迎页；
 * - 展示当前会话的消息列表（AI 消息用 Markdown 渲染）；
 * - 流式生成期间展示状态提示；
 * - 自动滚动到底部（用户手动上滑查看历史时不强制滚动）。
 */

import { computed, nextTick, ref, watch } from 'vue'
import { useChatStore } from '../stores/chat'
import ChatInput from './ChatInput.vue'
import MarkdownRenderer from './MarkdownRenderer.vue'
import { Loading, CircleCheck, CircleClose } from '@element-plus/icons-vue'

const chatStore = useChatStore()

// 消息列表 DOM 容器，用于控制滚动位置
const messageListRef = ref<HTMLElement | null>(null)

// 当前会话消息（会话切换时自动更新）
const messages = computed(() => {
  return chatStore.currentConversation?.messages ?? []
})

/**
 * 滚动到底部
 * @param force 是否强制滚动（忽略"用户是否在底部"的判断）
 *
 * nextTick 确保 DOM 已根据最新消息更新完成，否则 scrollHeight 是旧值。
 */
async function scrollToBottom(force = false) {
  await nextTick()

  const container = messageListRef.value

  if (!container) return

  // 只有用户本来就在底部附近，或显式要求时才自动滚动，
  // 避免用户正在向上翻看历史时被强行拉回底部
  if (force || isNearBottom.value) {
    container.scrollTop = container.scrollHeight
  }
}

/**
 * 监听消息变化：内容增长（流式输出）或新增消息时自动滚动
 * - deep: true 监听消息对象内部 content 的变化；
 * - flush: 'post' 在 DOM 更新后再执行；
 * - immediate: true 首次进入时也滚动到底部。
 */
watch(
  messages,
  () => {
    scrollToBottom()
  },
  {
    deep: true,
    flush: 'post',
    immediate: true,
  },
)

// 用户当前是否接近列表底部
const isNearBottom = ref(true)

/**
 * 滚动事件处理：计算距离底部的像素值
 * 阈值 80px 内视为"在底部附近"
 */
function handleScroll() {
  const container = messageListRef.value

  if (!container) return

  const distance = container.scrollHeight - container.scrollTop - container.clientHeight

  isNearBottom.value = distance < 80
}
</script>

<template>
  <main class="chat-main">
    <!-- 空状态：还没有选中任何会话 -->
    <div v-if="!chatStore.currentConversation" class="welcome">
      <h1>你好，我是 AI 助手</h1>
      <p>有什么技术问题可以帮你解决？</p>
    </div>

    <!-- 消息列表 -->
    <div v-else class="message-list" ref="messageListRef" @scroll="handleScroll">
      <div
        v-for="message in chatStore.currentConversation.messages"
        :key="message.id"
        class="message"
        :class="message.role"
      >
        <strong>
          {{ message.role === 'user' ? '你' : 'AI 助手' }}
        </strong>
        <!-- Agent 工具调用过程：仅 AI 消息且收到工具事件时展示；
             位于正文上方，体现"先调用工具、再生成回答"的执行顺序 -->
        <div v-if="message.role === 'assistant' && message.toolTraces?.length" class="tool-traces">
          <!-- 工具调用统计 -->
          <div class="tool-summary">
            <span> 工具调用：{{ message.toolTraces.length }} 次 </span>

            <span class="completed">
              已完成：
              {{ message.toolTraces.filter((item) => item.status !== 'running').length }}
              /
              {{ message.toolTraces.length }}
            </span>

            <span class="success">
              成功：
              {{ message.toolTraces.filter((item) => item.status === 'success').length }}
            </span>

            <span class="error">
              失败：
              {{ message.toolTraces.filter((item) => item.status === 'error').length }}
            </span>

            <span class="running">
              执行中：
              {{ message.toolTraces.filter((item) => item.status === 'running').length }}
            </span>
          </div>
          <!-- key 用 callId 而不是数组下标：同一次调用的状态更新（running→success/error）
               会复用同一个 DOM 节点，避免列表重建或错位；callId 全局唯一，比下标更稳定 -->
          <div v-for="trace in message.toolTraces" :key="trace.callId" class="tool-trace">
            <div class="tool-header">
              <div class="tool-name">
                <!-- running 使用旋转 Loading，success/error 分别用绿勾与红叉，
                     让用户无需阅读文字即可判断工具状态 -->
                <el-icon v-if="trace.status === 'running'" class="is-loading">
                  <Loading />
                </el-icon>

                <el-icon v-else-if="trace.status === 'success'" color="#67c23a">
                  <CircleCheck />
                </el-icon>

                <el-icon v-else color="#f56c6c">
                  <CircleClose />
                </el-icon>

                <strong>{{ trace.toolName }}</strong>
              </div>

              <span :class="['tool-status', trace.status]">
                {{
                  trace.status === 'running'
                    ? '执行中'
                    : trace.status === 'success'
                      ? '执行成功'
                      : '执行失败'
                }}
              </span>
            </div>

            <div class="tool-detail">
              <!-- 参数始终展示，便于理解模型为什么这样调用工具；
                   结果与错误按状态二选一展示，避免 running 阶段出现空白误导 -->
              <div class="tool-label">调用参数</div>
              <pre>{{ JSON.stringify(trace.args, null, 2) }}</pre>

              <template v-if="trace.status === 'success'">
                <div class="tool-label">执行结果</div>
                <pre>{{ trace.result }}</pre>

                <div v-if="trace.duration !== undefined" class="tool-duration">
                  耗时：{{ trace.duration }} ms
                </div>
              </template>

              <template v-if="trace.status === 'error'">
                <div class="tool-label">错误信息</div>
                <pre class="tool-error">{{ trace.error }}</pre>
              </template>
            </div>
          </div>
        </div>

        <div class="message-content">
          <!-- AI 回复支持 Markdown；用户输入按纯文本展示 -->
          <MarkdownRenderer v-if="message.role === 'assistant'" :content="message.content" />

          <span v-else>{{ message.content }}</span>
        </div>
      </div>
    </div>

    <!-- 生成状态提示：按状态机分支展示 -->
    <div v-if="chatStore.generationStatus === 'connecting'" class="generation-status">
      <el-icon class="is-loading">
        <Loading />
      </el-icon>
      正在连接 AI...
    </div>

    <div v-else-if="chatStore.generationStatus === 'streaming'" class="generation-status">
      AI 正在思考并生成回答...
    </div>

    <div v-else-if="chatStore.generationStatus === 'stopped'" class="generation-status">
      已停止生成
    </div>

    <div v-else-if="chatStore.generationStatus === 'error'" class="generation-status error">
      生成失败，请重试
    </div>

    <!-- 底部输入框 -->
    <ChatInput />
  </main>
</template>

<style scoped>
/* 主区域占满剩余空间，内部纵向布局 */
.chat-main {
  flex: 1;
  min-width: 0;
  height: 100vh;
  overflow-y: auto;
  padding: 40px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

/* 欢迎页居中 */
.welcome {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

/* 消息列表：占据剩余空间并独立滚动 */
.message-list {
  max-width: 900px;
  margin: 0 auto;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px;
}

.message {
  padding: 20px;
  margin-bottom: 16px;
  border-radius: 12px;
}

/* 用户消息浅灰底，AI 消息白底 + 边框，形成视觉区分 */
.message.user {
  background: #f3f4f6;
}

.message.assistant {
  background: #fff;
  border: 1px solid #e5e7eb;
}

.message p {
  white-space: pre-wrap;
}

.message-content {
  max-width: 100%;
  min-width: 0;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

/* 用户消息保留换行与长单词换行 */
.message-content span {
  white-space: pre-wrap;
  word-break: break-word;
}

.generation-status {
  padding: 8px 16px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.generation-status.error {
  color: var(--el-color-danger);
}
/* Agent 工具调用区域：卡片纵向排列，与 AI 正文保持间距 */
.tool-traces {
  margin: 12px 0 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tool-trace {
  padding: 12px 14px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #f9fafb;
}

.tool-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tool-name {
  display: flex;
  align-items: center;
  gap: 8px;
}

.tool-status {
  font-size: 12px;
}

.tool-status.running {
  color: #409eff;
}

.tool-status.success {
  color: #67c23a;
}

.tool-status.error,
.tool-error {
  color: #f56c6c;
}

.tool-detail {
  margin-top: 12px;
}

.tool-label {
  margin: 8px 0 4px;
  font-size: 12px;
  color: #909399;
}

.tool-detail pre {
  margin: 0;
  padding: 8px;
  border-radius: 4px;
  background: #f0f2f5;
  /* 保留 JSON 格式化换行，同时允许长参数/长结果自动折行，避免撑破聊天气泡 */
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
}

.tool-duration {
  margin-top: 8px;
  text-align: right;
  font-size: 12px;
  color: #909399;
}
/* Agent 工具调用统计：一行胶囊标签，容器本身无边框无底色，
   各标签用「浅色底 + 同色系文字」区分状态，与设计稿保持一致 */
.tool-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  font-size: 12px;
}

/* 通用胶囊：默认蓝色，对应「工具调用」总次数；
   其余状态类只覆盖底色与文字色，结构保持一致 */
.tool-summary > span {
  padding: 3px 10px;
  border-radius: 999px;
  line-height: 1.6;
  background: #dbecfc;
  color: #0285ff;
}

/* 已完成 / 成功：浅绿底 + 绿字 */
.tool-summary .completed,
.tool-summary .success {
  background: #d7f2e1;
  color: #008635;
}

/* 失败：浅红底 + 红字 */
.tool-summary .error {
  background: #fbdedd;
  color: #e02e2a;
}

/* 执行中：浅蓝底 + 蓝字 */
.tool-summary .running {
  background: #dbecfc;
  color: #0285ff;
}
</style>
