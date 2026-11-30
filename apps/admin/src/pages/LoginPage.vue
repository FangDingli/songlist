<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { message } from 'antdv-next'
import { LockOutlined, UserOutlined } from '@antdv-next/icons'
import { ApiError } from '../api/client'
import { sanitizeNextPath } from '../router'
import { login } from '../stores/auth'
import ThemeToggle from '../components/ThemeToggle.vue'

interface SampleSong {
  title: string
  singer: string
  lang: string
  tag: string
  paid?: string
}

const SAMPLE_SONGS: SampleSong[] = [
  { title: '晴天', singer: '周杰伦', lang: '国语', tag: '流行' },
  { title: 'Lemon', singer: '米津玄师', lang: '日语', tag: '日系', paid: '30SC' },
  { title: '大鱼', singer: '周深', lang: '国语', tag: '古风' },
]

const route = useRoute()
const router = useRouter()

const form = reactive({
  identifier: '',
  password: '',
})
const loading = ref(false)
const errorMsg = ref('')
const activeSampleIdx = ref(0)

const activeSample = computed(() => SAMPLE_SONGS[activeSampleIdx.value] ?? SAMPLE_SONGS[0]!)

async function handleSubmit() {
  errorMsg.value = ''
  const identifier = form.identifier.trim()
  if (!identifier) {
    errorMsg.value = '请输入主播 ID、B 站 UID 或管理员账号'
    return
  }
  if (!form.password) {
    errorMsg.value = '请输入密码'
    return
  }

  loading.value = true
  try {
    await login(identifier, form.password)
    message.success('登录成功')
    await router.replace(sanitizeNextPath(route.query.next))
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="min-h-screen login-grid-bg flex flex-col items-center justify-center p-4 sm:p-6 relative">
    <!-- 右上角主题切换 -->
    <div class="fixed top-4 right-4 z-10 studio-surface p-0.5">
      <ThemeToggle />
    </div>

    <div class="w-full max-w-860px studio-surface overflow-hidden grid grid-cols-1 lg:grid-cols-12">
      <!-- 左侧：产品气质与可交互微型歌单预览（中性底面，无蓝紫渐变） -->
      <section
        class="hidden lg:flex lg:col-span-5 flex-col justify-between p-7 studio-subtle border-r studio-border"
      >
        <div class="space-y-6">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-[6px] bg-[#1677FF] text-white flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" class="w-4.5 h-4.5" fill="none" stroke="currentColor" stroke-width="1.8">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="2.6" />
                <path d="M12 6.5a5.5 5.5 0 0 1 5.5 5.5" stroke-linecap="round" />
              </svg>
            </div>
            <div>
              <div class="font-600 text-sm studio-text leading-tight">歌单管理台</div>
              <div class="text-[11px] studio-text-muted leading-tight">Songlist Console</div>
            </div>
          </div>

          <div class="space-y-1.5">
            <h1 class="text-xl font-600 leading-snug m-0 studio-text">
              维护你的点歌单，<br />一键发布静态页。
            </h1>
            <p class="text-xs studio-text-secondary leading-relaxed m-0">
              歌单改动实时入库，手动发布后同步至静态站点，观众访问零延迟。
            </p>
          </div>

          <!-- 可点击的迷你歌单卡片预览 -->
          <div class="space-y-2 pt-1">
            <div class="flex items-center justify-between text-[11px] studio-text-muted">
              <span>观众端卡片示意</span>
              <span>点击切换口令</span>
            </div>

            <div class="space-y-2">
              <button
                v-for="(song, idx) in SAMPLE_SONGS"
                :key="song.title"
                type="button"
                class="w-full text-left px-3 py-2.5 rounded-[6px] border transition-colors cursor-pointer bg-[var(--s-surface)]"
                :class="
                  activeSampleIdx === idx
                    ? 'border-[#1677FF] bg-[var(--s-brand-soft)]'
                    : 'studio-border hover:studio-border-strong'
                "
                @click="activeSampleIdx = idx"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-600 text-sm studio-text truncate">{{ song.title }}</span>
                  <a-tag v-if="song.paid" color="gold" class="m-0 text-[11px] leading-4 px-1.5">
                    {{ song.paid }}
                  </a-tag>
                  <span v-else class="text-[11px] studio-text-muted">{{ song.lang }}</span>
                </div>
                <div class="flex items-center justify-between gap-2 mt-1">
                  <span class="text-xs studio-text-secondary truncate">{{ song.singer }}</span>
                  <span class="text-[11px] studio-text-muted">#{{ song.tag }}</span>
                </div>
              </button>
            </div>

            <div class="px-3 py-2 rounded-[6px] border border-dashed studio-border-strong text-xs flex items-center justify-between gap-2 bg-[var(--s-surface)]">
              <span class="studio-text-muted shrink-0">复制口令</span>
              <code class="truncate border-0 bg-transparent p-0 text-[#1677FF]">
                点歌 {{ activeSample.title }} {{ activeSample.singer }}
              </code>
            </div>
          </div>
        </div>

        <div class="text-[11px] studio-text-muted pt-5 border-t studio-border flex items-center justify-between">
          <span>静态直出 · 快照回滚</span>
          <span>Antdv-Next</span>
        </div>
      </section>

      <!-- 右侧：清爽 Ant Design 登录表单 -->
      <section class="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
        <div class="mb-6">
          <div class="flex items-center gap-2 lg:hidden mb-4">
            <div class="w-7 h-7 rounded-[6px] bg-[#1677FF] text-white flex items-center justify-center">
              <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.8">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="2.6" />
              </svg>
            </div>
            <span class="font-600 text-sm studio-text">歌单管理台</span>
          </div>

          <h2 class="text-2xl font-600 studio-text m-0">登录工作台</h2>
          <p class="text-sm studio-text-secondary mt-1.5 mb-0">
            输入 <strong>主播 ID</strong>、<strong>B 站 UID</strong> 或管理员账号 <code>admin</code>
          </p>
        </div>

        <a-alert
          v-if="errorMsg"
          type="error"
          show-icon
          :title="errorMsg"
          class="mb-4"
        />

        <a-form layout="vertical" :model="form" @finish="handleSubmit">
          <a-form-item label="登录账号" name="identifier" required>
            <a-input
              v-model:value="form.identifier"
              placeholder="如 shio、B 站 UID 或 admin"
              autocomplete="username"
              size="large"
              allow-clear
            >
              <template #prefix><UserOutlined class="studio-text-muted" /></template>
            </a-input>
          </a-form-item>

          <a-form-item label="密码" name="password" required>
            <a-input-password
              v-model:value="form.password"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              size="large"
            >
              <template #prefix><LockOutlined class="studio-text-muted" /></template>
            </a-input-password>
          </a-form-item>

          <a-button
            type="primary"
            html-type="submit"
            block
            size="large"
            class="mt-1"
            :loading="loading"
          >
            登录
          </a-button>
        </a-form>

        <div class="mt-6 pt-4 border-t studio-border text-xs studio-text-muted flex items-center justify-between gap-2 flex-wrap">
          <span>仅限已开通主播与管理员使用</span>
          <span>忘记密码请联系管理员重置</span>
        </div>
      </section>
    </div>
  </main>
</template>
