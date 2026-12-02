<script setup lang="ts">
import { CheckOutlined, CopyOutlined, LockOutlined, PlayCircleOutlined, UserOutlined } from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '../api/client'
import ThemeColorPicker from '../components/ThemeColorPicker.vue'
import ThemeToggle from '../components/ThemeToggle.vue'
import { sanitizeNextPath } from '../router'
import { login } from '../stores/auth'
import { presetTagColor } from '../utils/color'
import { greeting } from '../utils/format'

interface SampleSong {
  no: string
  title: string
  singer: string
  lang: string
  tag: string
  paid?: string
  hasVideo?: boolean
}

const SAMPLE_SONGS: SampleSong[] = [
  { no: '01', title: '晴天', singer: '周杰伦', lang: '国语', tag: '流行', hasVideo: true },
  { no: '02', title: 'Lemon', singer: '米津玄师', lang: '日语', tag: '日系', paid: '30SC' },
  { no: '03', title: '大鱼', singer: '周深', lang: '国语', tag: '古风', hasVideo: true },
  { no: '04', title: '夜に駆ける', singer: 'YOASOBI', lang: '日语', tag: '燃曲', paid: '舰长' }
]

const WORKFLOW_STEPS = [
  { num: '01', title: '库内维护', desc: '歌曲、配置与背景图统一写入 SQLite' },
  { num: '02', title: '自动双快照', desc: '发布前自动留存歌曲快照，误操作可回滚' },
  { num: '03', title: '静态直出', desc: '生成纯静态 JSON，观众侧零 API 延迟' }
]

const { message } = App.useApp()
const route = useRoute()
const router = useRouter()

const form = reactive({
  identifier: '',
  password: ''
})
const loading = ref(false)
const errorMsg = ref('')
const activeSampleIdx = ref(0)
const copiedPulse = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | null = null

const activeSample = computed(() => SAMPLE_SONGS[activeSampleIdx.value] ?? SAMPLE_SONGS[0]!)
const greetingText = computed(() => greeting())

function selectSample(idx: number) {
  activeSampleIdx.value = idx
  copiedPulse.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copiedPulse.value = false
  }, 1400)
}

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
    message.success('登录成功，欢迎回来')
    await router.replace(sanitizeNextPath(route.query.next))
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <main class="min-h-screen flex flex-col lg:flex-row a-bg-container">
    <!-- 左侧工作室纸面展示区（建筑感细网格底纹，克制清晰，无暗黑霓虹渐变） -->
    <section
      class="hidden lg:flex lg:w-[54%] xl:w-[56%] studio-drafting-bg border-r a-border-border-secondary flex-col justify-between p-10 xl:p-14 select-none"
    >
      <!-- 顶部品牌标识 -->
      <div class="flex items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <span
            class="w-8 h-8 rounded-[6px] inline-flex items-center justify-center shrink-0"
            style="background-color: var(--studio-ink); color: var(--ant-color-bg-container)"
          >
            <svg viewBox="0 0 24 24" class="w-4.5 h-4.5" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="8.5" />
              <circle cx="12" cy="12" r="2.2" fill="currentColor" />
            </svg>
          </span>
          <div>
            <div class="text-sm font-600 a-color-text leading-tight">歌单管理台</div>
            <div class="text-[11px] font-mono a-color-text-tertiary leading-tight">SONGLIST CONSOLE</div>
          </div>
        </div>

        <a-tag color="processing" class="m-0! font-mono text-[11px]!">STATIC PUBLISH ARCHITECTURE</a-tag>
      </div>

      <!-- 中部主叙事与真实观众端歌卡体验 -->
      <div class="max-w-520px my-auto py-8 space-y-7">
        <div class="space-y-3">
          <div class="console-eyebrow">MULTI-STREAMER REPERTOIRE CONSOLE</div>
          <h1 class="text-3xl font-600 a-color-text leading-[1.3] tracking-tight m-0">
            数据库化的是管理，
            <br />
            直出给观众的仍是高速静态页。
          </h1>
          <p class="text-sm a-color-text-secondary leading-relaxed m-0">
            在线维护曲库、曲风标签、主题配色与点歌口令；确认无误后手动发布，自动生成静态产物与回滚快照。
          </p>
        </div>

        <!-- 真实歌卡交互演示 -->
        <div class="console-panel p-4 space-y-3">
          <div class="flex items-center justify-between text-xs a-color-text-tertiary">
            <span class="font-600 a-color-text-secondary">观众端歌卡交互示例</span>
            <span>点击任意歌曲试看点歌口令</span>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <button
              v-for="(song, idx) in SAMPLE_SONGS"
              :key="song.title"
              type="button"
              class="relative overflow-hidden text-left p-3 rounded-[6px] border cursor-pointer transition-colors"
              :class="
                activeSampleIdx === idx
                  ? 'a-bg-primary-bg a-border-primary'
                  : 'a-bg-container a-border-border-secondary hover:a-border-border'
              "
              @click="selectSample(idx)"
            >
              <span
                class="pointer-events-none select-none absolute right-2.5 bottom-1 text-26px leading-none font-600 tabular-nums opacity-[0.06] a-color-text"
              >
                {{ song.no }}
              </span>

              <div class="relative z-10 flex items-center justify-between gap-1.5">
                <span class="font-600 text-[13px] a-color-text truncate">{{ song.title }}</span>
                <span v-if="song.paid" class="paid-chip text-[10px]! px-1.5! py-0! shrink-0">
                  {{ song.paid }}
                </span>
                <PlayCircleOutlined
                  v-else-if="song.hasVideo"
                  class="text-xs shrink-0"
                  style="color: var(--studio-bilibili)"
                />
              </div>

              <div class="relative z-10 text-xs a-color-text-secondary truncate mt-0.5">
                {{ song.singer }}
              </div>

              <div class="relative z-10 flex items-center gap-1.5 mt-2">
                <a-tag :color="presetTagColor(song.tag)" class="m-0! text-[10px]! leading-16px! px-1.5!">
                  {{ song.tag }}
                </a-tag>
                <span class="text-[11px] a-color-text-tertiary">{{ song.lang }}</span>
              </div>
            </button>
          </div>

          <!-- 模拟点歌口令条 -->
          <div
            class="px-3 py-2 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary flex items-center justify-between gap-2 text-xs"
          >
            <div class="flex items-center gap-2 min-w-0">
              <CopyOutlined class="a-color-text-tertiary shrink-0" />
              <span class="font-mono a-color-text truncate">
                点歌 {{ activeSample.title }} {{ activeSample.singer }}
              </span>
            </div>
            <span
              class="inline-flex items-center gap-1 text-[11px] font-600 shrink-0"
              :class="copiedPulse ? 'a-color-success' : 'a-color-text-tertiary'"
            >
              <CheckOutlined v-if="copiedPulse" />
              {{ copiedPulse ? '已模拟复制' : '待点选' }}
            </span>
          </div>
        </div>

        <!-- 三步发布架构条 -->
        <div class="grid grid-cols-3 gap-3">
          <div
            v-for="step in WORKFLOW_STEPS"
            :key="step.num"
            class="rounded-[6px] border a-border-border-secondary a-bg-container p-3"
          >
            <div class="font-mono text-[11px] font-600 a-color-primary">{{ step.num }}</div>
            <div class="text-xs font-600 a-color-text mt-1">{{ step.title }}</div>
            <div class="text-[11px] a-color-text-tertiary mt-0.5 leading-snug">{{ step.desc }}</div>
          </div>
        </div>
      </div>

      <!-- 底部注脚 -->
      <div
        class="flex items-center justify-between text-xs a-color-text-tertiary pt-4 border-t a-border-border-secondary"
      >
        <span>Antdv-Next 设计体系 · 读写隔离静态托管</span>
        <span class="font-mono">Asia/Shanghai</span>
      </div>
    </section>

    <!-- 右侧纯净登录表单区 -->
    <section class="flex-1 flex flex-col justify-between p-6 sm:p-10 lg:p-12 a-bg-container">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2.5 lg:invisible">
          <span
            class="w-7 h-7 rounded-[6px] inline-flex items-center justify-center shrink-0"
            style="background-color: var(--studio-ink); color: var(--ant-color-bg-container)"
          >
            <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="8.5" />
              <circle cx="12" cy="12" r="2.2" fill="currentColor" />
            </svg>
          </span>
          <span class="font-600 text-sm a-color-text">歌单管理台</span>
        </div>

        <div class="flex items-center gap-2">
          <ThemeColorPicker />
          <ThemeToggle variant="segmented" />
        </div>
      </div>

      <div class="w-full max-w-360px mx-auto my-auto py-8">
        <div class="mb-6">
          <div class="console-eyebrow mb-1.5">{{ greetingText }} · SIGN IN</div>
          <h2 class="text-2xl font-600 a-color-text m-0 tracking-tight">登录歌单管理台</h2>
          <p class="text-xs a-color-text-secondary mt-2 mb-0 leading-relaxed">
            支持使用主播 ID、B 站 UID 或管理员
            <code>admin</code>
            账号登录，不区分大小写。
          </p>
        </div>

        <a-alert v-if="errorMsg" type="error" show-icon :title="errorMsg" class="mb-4" />

        <a-form layout="vertical" :model="form" @finish="handleSubmit">
          <a-form-item label="登录账号" name="identifier" required>
            <a-input
              v-model:value="form.identifier"
              placeholder="输入主播 ID、B 站 UID 或 admin"
              autocomplete="username"
              size="large"
              allow-clear
            >
              <template #prefix><UserOutlined class="a-color-text-tertiary" /></template>
            </a-input>
          </a-form-item>

          <a-form-item label="登录密码" name="password" required>
            <a-input-password
              v-model:value="form.password"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              size="large"
            >
              <template #prefix><LockOutlined class="a-color-text-tertiary" /></template>
            </a-input-password>
          </a-form-item>

          <a-button type="primary" html-type="submit" block size="large" class="mt-2" :loading="loading">
            登录进入工作台
          </a-button>
        </a-form>

        <a-divider class="my-6!" />

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs a-color-text-tertiary">
          <span>不开放自助注册，账号由管理员开通</span>
          <span>忘记密码请联系管理员重置</span>
        </div>
      </div>

      <div class="text-center lg:text-right text-[11px] a-color-text-tertiary font-mono">Songlist Console</div>
    </section>
  </main>
</template>
