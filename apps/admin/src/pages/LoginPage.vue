<script setup lang="ts">
import {
  ArrowRightOutlined,
  CheckOutlined,
  CopyOutlined,
  LockOutlined,
  QrcodeOutlined,
  SkinOutlined,
  ThunderboltOutlined,
  UserOutlined
} from '@antdv-next/icons'
import { computeViewerTheme, ViewerSongCard, type ViewerSong } from '@songlist/viewer-ui'
import { App } from 'antdv-next'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '../api/client'
import ThemeColorPicker from '../components/ThemeColorPicker.vue'
import ThemeToggle from '../components/ThemeToggle.vue'
import { isDark, themePrimary } from '../composables/useTheme'
import { sanitizeNextPath } from '../router'
import { login } from '../stores/auth'
import { greeting } from '../utils/format'

interface StagePalette {
  name: string
  hex: string
}

const STAGE_PALETTES: readonly StagePalette[] = [
  { name: '晴空蓝', hex: '#1677FF' },
  { name: '樱珊瑚', hex: '#FB7299' },
  { name: '薄荷青', hex: '#0D9488' },
  { name: '落日橘', hex: '#EA580C' }
]

const DEMO_SONGS: ViewerSong[] = [
  { id: 1, title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行/怀旧' },
  { id: 2, title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系/治愈', paid: '30SC' },
  { id: 3, title: '大鱼', singer: '周深', lang: '国语', genre: '古风/抒情' },
  { id: 4, title: '夜に駆ける', singer: 'YOASOBI', lang: '日语', genre: '燃曲', paid: '舰长' }
]

const MARQUEE_ROW_1 = [
  '晴天',
  'Lemon',
  '大鱼',
  '夜に駆ける',
  '起风了',
  '勾指起誓',
  '告白气球',
  '红豆',
  '打上花火',
  '稻香'
]

const MARQUEE_ROW_2 = [
  '孤勇者',
  '恋爱循环',
  '小幸运',
  '群青',
  '海阔天空',
  '青花瓷',
  '星茶会',
  '平凡之路',
  '光年之外',
  '最初的梦想'
]

const HIGHLIGHTS = [
  {
    icon: SkinOutlined,
    title: '专属外观随心搭',
    desc: '主题配色、电脑与手机双端壁纸自由定制'
  },
  {
    icon: ThunderboltOutlined,
    title: '歌单打理更省心',
    desc: '表格一键导入导出，拖一拖就能排顺序'
  },
  {
    icon: QrcodeOutlined,
    title: '个性二维码即刻出',
    desc: '支持渐变色、背景图与分享海报直接发动态'
  }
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

const showcaseHex = ref<string>(themePrimary.value)
const activeSampleIdx = ref(0)
const copiedPulse = ref(false)
const spotlightX = ref(50)
const spotlightY = ref(38)
let copyTimer: ReturnType<typeof setTimeout> | null = null

watch(themePrimary, next => {
  showcaseHex.value = next
})

const stageTheme = computed(() => computeViewerTheme(showcaseHex.value, isDark.value, false))
const activeSample = computed(() => DEMO_SONGS[activeSampleIdx.value] ?? DEMO_SONGS[0]!)
const greetingText = computed(() => greeting())

const stageStyle = computed(() => ({
  ...stageTheme.value.vars,
  '--stage-mx': `${spotlightX.value}%`,
  '--stage-my': `${spotlightY.value}%`,
  '--stage-brand': stageTheme.value.brand
}))

function handleStagePointerMove(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  spotlightX.value = Math.round(((e.clientX - rect.left) / rect.width) * 100)
  spotlightY.value = Math.round(((e.clientY - rect.top) / rect.height) * 100)
}

function selectSample(idx: number) {
  activeSampleIdx.value = idx
  copiedPulse.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copiedPulse.value = false
  }, 1600)
}

function pickRandomSample() {
  if (DEMO_SONGS.length <= 1) return
  let next = activeSampleIdx.value
  while (next === activeSampleIdx.value) {
    next = Math.floor(Math.random() * DEMO_SONGS.length)
  }
  selectSample(next)
}

async function handleSubmit() {
  errorMsg.value = ''
  const identifier = form.identifier.trim()
  if (!identifier) {
    errorMsg.value = '请输入登录账号（主播 ID、B 站 UID 或管理员账号）'
    return
  }
  if (!form.password) {
    errorMsg.value = '请输入登录密码'
    return
  }

  loading.value = true
  try {
    await login(identifier, form.password)
    message.success('登录成功，欢迎回来')
    await router.replace(sanitizeNextPath(route.query.next))
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '登录失败，请检查账号和密码后重试'
  } finally {
    loading.value = false
  }
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <main class="min-h-screen flex flex-col lg:flex-row a-bg-container overflow-x-hidden">
    <!-- 左侧：沉浸式音乐舞台展示区（随主题色与亮/暗模式实时流动变化） -->
    <section
      class="login-stage hidden lg:flex lg:w-[57%] xl:w-[59%] relative overflow-hidden border-r a-border-border-secondary flex-col justify-between p-7 xl:p-10 select-none"
      :class="isDark ? 'is-dark' : 'is-light'"
      :style="stageStyle"
      @mousemove="handleStagePointerMove"
    >
      <!-- 背景层：柔和聚光灯 + 漂浮主题光晕 + 细微音律点阵 + 远景歌名流光条 -->
      <div class="stage-dot-grid" aria-hidden="true" />
      <div class="stage-orb stage-orb-1" aria-hidden="true" />
      <div class="stage-orb stage-orb-2" aria-hidden="true" />
      <div class="stage-spotlight" aria-hidden="true" />

      <div class="stage-marquee-wrap" aria-hidden="true">
        <div class="stage-marquee-track">
          <span v-for="(name, i) in [...MARQUEE_ROW_1, ...MARQUEE_ROW_1]" :key="`r1-${i}`" class="stage-marquee-item">
            {{ name }}
          </span>
        </div>
        <div class="stage-marquee-track stage-marquee-reverse">
          <span v-for="(name, i) in [...MARQUEE_ROW_2, ...MARQUEE_ROW_2]" :key="`r2-${i}`" class="stage-marquee-item">
            {{ name }}
          </span>
        </div>
      </div>

      <!-- 顶部品牌栏 -->
      <header class="relative z-10 flex items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <div class="vinyl-badge" aria-hidden="true">
            <span class="vinyl-badge-groove" />
            <span class="vinyl-badge-core" />
          </div>
          <div>
            <div class="text-[15px] font-700 leading-tight" style="color: rgb(var(--v-text-primary))">专属歌单小站</div>
            <div class="text-[11px] font-mono tracking-wide mt-0.5" style="color: rgb(var(--v-text-tertiary))">
              vupsong.com
            </div>
          </div>
        </div>

        <div class="stage-live-pill">
          <span class="live-dot-wrap">
            <span class="live-dot-ping" />
            <span class="live-dot-core" />
          </span>
          <span>在线点歌 · 随时焕新</span>
        </div>
      </header>

      <!-- 中部主叙事 + 实时互动歌单预览舞台 -->
      <div class="relative z-10 max-w-[590px] w-full mx-auto my-auto py-4 space-y-5">
        <div class="space-y-2.5">
          <div class="inline-flex items-center gap-2 stage-eyebrow-pill">
            <span class="eq-mini" aria-hidden="true">
              <i class="eq-bar eq-b1" />
              <i class="eq-bar eq-b2" />
              <i class="eq-bar eq-b3" />
              <i class="eq-bar eq-b4" />
            </span>
            <span>为爱唱歌的你打造</span>
          </div>

          <h1
            class="text-[28px] xl:text-[34px] font-700 leading-[1.24] tracking-tight m-0"
            style="color: rgb(var(--v-text-primary))"
          >
            <span class="block">把每一首拿手好歌，</span>
            <span class="inline-flex items-baseline flex-wrap">
              <span>放进</span>
              <span class="stage-headline-accent">会发光的专属歌单</span>
            </span>
          </h1>

          <p class="text-[14px] leading-relaxed m-0 max-w-[520px]" style="color: rgb(var(--v-text-secondary))">
            挑一套喜欢的主题配色与壁纸，随时添歌排顺序、一键生成个性歌单二维码。观众点开就能搜歌、一键复制点歌口令。
          </p>
        </div>

        <!-- 实时可交互歌单舞台卡片 -->
        <div class="stage-glass-card p-4 xl:p-5 space-y-4">
          <!-- 舞台顶条：旋转黑胶唱片 + 当前选中曲目 + 实时换色胶囊 -->
          <div
            class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-black/6 dark:border-white/10"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="vinyl-disc" :class="{ 'vinyl-disc-pulse': copiedPulse }" aria-hidden="true">
                <svg viewBox="0 0 64 64" class="w-full h-full">
                  <defs>
                    <linearGradient id="vinylSheen" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stop-color="#33394A" />
                      <stop offset="50%" stop-color="#141824" />
                      <stop offset="100%" stop-color="#293042" />
                    </linearGradient>
                  </defs>
                  <circle cx="32" cy="32" r="30" fill="url(#vinylSheen)" />
                  <circle cx="32" cy="32" r="24" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="0.9" />
                  <circle cx="32" cy="32" r="19" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.9" />
                  <circle cx="32" cy="32" r="14" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="0.9" />
                  <circle cx="32" cy="32" r="10.5" :fill="stageTheme.brand" />
                  <circle cx="32" cy="32" r="3" fill="#FFFFFF" />
                </svg>
              </div>

              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-[11px] font-600" style="color: rgb(var(--v-brand-strong))">
                    点击卡片试看点歌效果
                  </span>
                  <span class="eq-mini" aria-hidden="true">
                    <i class="eq-bar eq-b1" />
                    <i class="eq-bar eq-b2" />
                    <i class="eq-bar eq-b3" />
                    <i class="eq-bar eq-b4" />
                  </span>
                </div>
                <div class="text-[13px] font-700 truncate mt-0.5" style="color: rgb(var(--v-text-primary))">
                  {{ activeSample.title }}
                  <span class="font-500 text-xs" style="color: rgb(var(--v-text-secondary))">
                    · {{ activeSample.singer }}
                  </span>
                </div>
              </div>
            </div>

            <!-- 舞台实时换色器 -->
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[11px] mr-0.5" style="color: rgb(var(--v-text-tertiary))">试换配色</span>
              <ATooltip v-for="p in STAGE_PALETTES" :key="p.hex" :title="p.name">
                <button
                  type="button"
                  :aria-label="`切换预览主题色：${p.name}`"
                  class="palette-dot"
                  :class="{ 'is-active': showcaseHex.toUpperCase() === p.hex }"
                  :style="{ backgroundColor: p.hex }"
                  @click="showcaseHex = p.hex"
                />
              </ATooltip>
            </div>
          </div>

          <!-- 复用真实 @songlist/viewer-ui 歌卡（2×2 交互演示） -->
          <div class="grid grid-cols-2 gap-x-3 gap-y-5 pt-2.5">
            <ViewerSongCard
              v-for="(song, idx) in DEMO_SONGS"
              :key="song.id"
              :song="song"
              :no="idx + 1"
              :dark="isDark"
              :cardWidth="248"
              :selected="activeSampleIdx === idx"
              :copied="activeSampleIdx === idx && copiedPulse"
              @order="selectSample(idx)"
            />
          </div>

          <!-- 点歌口令回显条 + 随机手气按钮 -->
          <div class="stage-order-bar">
            <div class="flex items-center gap-2 min-w-0">
              <CopyOutlined class="shrink-0 text-xs" style="color: rgb(var(--v-brand-strong))" />
              <span class="font-mono text-xs truncate" style="color: rgb(var(--v-text-primary))">
                点歌 {{ activeSample.title }} {{ activeSample.singer }}
              </span>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <span
                class="inline-flex items-center gap-1 text-[11px] font-600 transition-colors"
                :style="{ color: copiedPulse ? '#10B981' : 'rgb(var(--v-text-tertiary))' }"
              >
                <CheckOutlined v-if="copiedPulse" />
                {{ copiedPulse ? '已模拟复制口令' : '点击歌卡试一试' }}
              </span>

              <button type="button" class="stage-dice-btn" @click="pickRandomSample">手气不错</button>
            </div>
          </div>
        </div>

        <!-- 面向主播的三大核心体验亮点 -->
        <div class="grid grid-cols-3 gap-3">
          <div v-for="item in HIGHLIGHTS" :key="item.title" class="stage-feature-chip">
            <div class="stage-feature-icon">
              <component :is="item.icon" />
            </div>
            <div class="text-xs font-700 mt-2" style="color: rgb(var(--v-text-primary))">{{ item.title }}</div>
            <div class="text-[11px] mt-0.5 leading-snug" style="color: rgb(var(--v-text-secondary))">
              {{ item.desc }}
            </div>
          </div>
        </div>
      </div>

      <!-- 底部温暖注脚 -->
      <footer
        class="relative z-10 flex items-center justify-between text-xs pt-3 border-t border-black/6 dark:border-white/10"
        style="color: rgb(var(--v-text-tertiary))"
      >
        <span>轻松搭好专属歌单，让每一场直播都更好听</span>
        <span class="font-mono">vupsong.com</span>
      </footer>
    </section>

    <!-- 右侧：温暖通透的登录表单区 -->
    <section class="login-form-pane flex-1 relative flex flex-col justify-between p-6 sm:p-10 lg:p-12 a-bg-container">
      <!-- 顶部栏：移动端品牌标识 + 外观主题切换 -->
      <div class="relative z-10 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 lg:invisible">
          <div class="vinyl-badge vinyl-badge-sm" :style="stageStyle" aria-hidden="true">
            <span class="vinyl-badge-groove" />
            <span class="vinyl-badge-core" />
          </div>
          <div>
            <div class="font-700 text-sm a-color-text leading-tight">专属歌单小站</div>
            <div class="text-[10px] font-mono a-color-text-tertiary leading-tight">vupsong.com</div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <ThemeColorPicker />
          <ThemeToggle variant="segmented" />
        </div>
      </div>

      <!-- 登录表单主体 -->
      <div class="relative z-10 w-full max-w-[380px] mx-auto my-auto py-8">
        <!-- 移动端精简欢迎横幅（桌面端已由左侧舞台承载） -->
        <div
          class="lg:hidden mb-6 rounded-[10px] p-4 border a-border-border-secondary login-mobile-banner"
          :style="stageStyle"
        >
          <div class="flex items-center gap-3">
            <div class="vinyl-disc vinyl-disc-sm" aria-hidden="true">
              <svg viewBox="0 0 64 64" class="w-full h-full">
                <circle cx="32" cy="32" r="30" fill="#1B2130" />
                <circle cx="32" cy="32" r="21" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1" />
                <circle cx="32" cy="32" r="11" :fill="stageTheme.brand" />
                <circle cx="32" cy="32" r="3" fill="#FFFFFF" />
              </svg>
            </div>
            <div class="min-w-0">
              <div class="text-sm font-700 a-color-text">把你的拿手好歌，放进专属歌单</div>
              <div class="text-xs a-color-text-secondary mt-0.5">换配色、管曲库、一键生成个性二维码</div>
            </div>
          </div>
        </div>

        <div class="mb-7">
          <div
            class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-600 mb-3 login-greeting-pill"
          >
            <span class="w-1.5 h-1.5 rounded-full a-bg-primary inline-block" />
            <span>{{ greetingText }}，欢迎回来</span>
          </div>

          <h2 class="text-[26px] font-700 a-color-text m-0 tracking-tight leading-snug">登录你的歌单</h2>
          <p class="text-[13px] a-color-text-secondary mt-2 mb-0 leading-relaxed">
            输入你的主播账号、B 站 UID 或管理员账号即可进入管理，不区分大小写。
          </p>
        </div>

        <AAlert v-if="errorMsg" type="error" showIcon :title="errorMsg" class="mb-4" />

        <AForm layout="vertical" :model="form" @finish="handleSubmit">
          <AFormItem label="账号" name="identifier" required>
            <AInput
              v-model:value="form.identifier"
              placeholder="请输入主播 ID 或 B 站 UID"
              autocomplete="username"
              size="large"
              allowClear
            >
              <template #prefix><UserOutlined class="a-color-text-tertiary" /></template>
            </AInput>
          </AFormItem>

          <AFormItem label="密码" name="password" required>
            <AInputPassword
              v-model:value="form.password"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              size="large"
            >
              <template #prefix><LockOutlined class="a-color-text-tertiary" /></template>
            </AInputPassword>
          </AFormItem>

          <AButton
            type="primary"
            htmlType="submit"
            block
            size="large"
            class="mt-2 h-11! font-600 inline-flex! items-center justify-center gap-1.5"
            :loading="loading"
          >
            <span>进入我的歌单</span>
            <ArrowRightOutlined v-if="!loading" class="text-xs" />
          </AButton>
        </AForm>

        <ADivider class="my-6!" />

        <div
          class="rounded-[8px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-3 space-y-1 text-xs a-color-text-secondary"
        >
          <div class="font-600 a-color-text">需要开通账号或忘记密码？</div>
          <p class="m-0 leading-relaxed a-color-text-tertiary">
            本站暂不开放自助注册。如需开通专属歌单，或忘记了登录密码，请联系管理员为你开通或重置。
          </p>
        </div>
      </div>

      <div class="relative z-10 text-center lg:text-right text-xs a-color-text-tertiary">
        vupsong.com · 为每一位爱唱歌的你而生
      </div>
    </section>
  </main>
</template>

<style scoped>
/* === 左侧动态音乐舞台 === */
.login-stage {
  background-color: rgb(var(--v-bg-base));
  transition: background-color 0.35s ease;
}

.login-stage.is-light {
  background-image:
    radial-gradient(640px circle at 12% 10%, rgb(var(--v-brand) / 0.14), transparent 62%),
    radial-gradient(560px circle at 88% 90%, rgb(var(--v-brand) / 0.12), transparent 64%);
}

.login-stage.is-dark {
  background-image:
    radial-gradient(660px circle at 12% 10%, rgb(var(--v-brand) / 0.22), transparent 60%),
    radial-gradient(560px circle at 88% 92%, rgb(var(--v-brand) / 0.16), transparent 62%);
}

/* 细微声学点阵底纹 */
.stage-dot-grid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: radial-gradient(rgb(var(--v-text-primary) / 0.08) 1px, transparent 1px);
  background-size: 22px 22px;
  mask-image: radial-gradient(ellipse 80% 75% at 50% 48%, #000 35%, transparent 100%);
  -webkit-mask-image: radial-gradient(ellipse 80% 75% at 50% 48%, #000 35%, transparent 100%);
}

/* 跟随鼠标的柔和舞台追光 */
.stage-spotlight {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(
    460px circle at var(--stage-mx, 50%) var(--stage-my, 38%),
    rgb(var(--v-brand) / 0.13),
    transparent 65%
  );
  transition: background 0.12s ease-out;
}

/* 缓慢呼吸流动的主题氛围光晕 */
.stage-orb {
  position: absolute;
  border-radius: 9999px;
  pointer-events: none;
  filter: blur(64px);
  opacity: 0.45;
  animation: orb-drift 15s ease-in-out infinite alternate;
}

.stage-orb-1 {
  width: 340px;
  height: 340px;
  top: -80px;
  right: -60px;
  background: radial-gradient(circle, rgb(var(--v-brand) / 0.36), transparent 72%);
}

.stage-orb-2 {
  width: 300px;
  height: 300px;
  bottom: -90px;
  left: -60px;
  background: radial-gradient(circle, rgb(var(--v-brand) / 0.28), transparent 72%);
  animation-delay: -7s;
}

/* 远景缓慢漂移的歌名字幕背景 */
.stage-marquee-wrap {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 13% 0;
  opacity: 0.045;
  mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
}

.login-stage.is-dark .stage-marquee-wrap {
  opacity: 0.065;
}

.stage-marquee-track {
  display: flex;
  align-items: center;
  gap: 28px;
  width: max-content;
  animation: marquee-scroll 44s linear infinite;
}

.stage-marquee-reverse {
  animation-direction: reverse;
  animation-duration: 52s;
}

.stage-marquee-item {
  font-size: 46px;
  font-weight: 800;
  letter-spacing: 0.04em;
  white-space: nowrap;
  color: rgb(var(--v-text-primary));
}

/* 顶部徽标与在线态胶囊 */
.vinyl-badge {
  position: relative;
  width: 36px;
  height: 36px;
  border-radius: 9999px;
  background: conic-gradient(from 0deg, #1d2333, #374157, #161b28, #2e374b, #1d2333);
  box-shadow: 0 6px 16px -4px rgb(var(--v-brand) / 0.4);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  animation: vinyl-spin 12s linear infinite;
}

.vinyl-badge-sm {
  width: 32px;
  height: 32px;
}

.vinyl-badge-groove {
  position: absolute;
  inset: 5px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.vinyl-badge-core {
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background-color: var(--stage-brand, #1677ff);
  border: 2.5px solid #fff;
  transition: background-color 0.3s ease;
}

.stage-live-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-text-secondary));
  background-color: rgb(var(--v-bg-card) / 0.78);
  border: 1px solid var(--v-glass-border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.live-dot-wrap {
  position: relative;
  width: 8px;
  height: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.live-dot-ping {
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  background-color: #10b981;
  animation: live-ping 2.2s cubic-bezier(0, 0, 0.2, 1) infinite;
}

.live-dot-core {
  position: relative;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background-color: #10b981;
}

/* 主标题与眉标 */
.stage-eyebrow-pill {
  padding: 4px 11px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  color: rgb(var(--v-brand-strong));
  background-color: rgb(var(--v-brand) / 0.11);
  border: 1px solid rgb(var(--v-brand) / 0.2);
}

.stage-headline-accent {
  position: relative;
  display: inline-block;
  color: rgb(var(--v-brand-strong));
  transition: color 0.3s ease;
}

.stage-headline-accent::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 2px;
  height: 8px;
  border-radius: 4px;
  background-color: rgb(var(--v-brand) / 0.2);
  z-index: -1;
  transition: background-color 0.3s ease;
}

/* 跳动频谱条 */
.eq-mini {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.eq-bar {
  display: block;
  width: 2.5px;
  height: 100%;
  border-radius: 2px;
  background-color: rgb(var(--v-brand-strong));
  transform-origin: bottom center;
  animation: eq-bounce 1.15s ease-in-out infinite;
}

.eq-b1 {
  animation-delay: 0s;
}

.eq-b2 {
  animation-delay: 0.22s;
}

.eq-b3 {
  animation-delay: 0.44s;
}

.eq-b4 {
  animation-delay: 0.14s;
}

/* 互动舞台磨砂主卡片 */
.stage-glass-card {
  border-radius: 20px;
  background-color: rgb(var(--v-bg-card) / 0.78);
  border: 1px solid var(--v-glass-border);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  box-shadow:
    0 22px 54px -26px rgb(var(--v-brand) / 0.34),
    inset 0 1px 0 var(--v-glass-highlight);
  transition:
    box-shadow 0.35s ease,
    border-color 0.35s ease;
}

/* 旋转黑胶唱片 */
.vinyl-disc {
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  flex-shrink: 0;
  box-shadow:
    0 0 0 2px rgb(var(--v-brand) / 0.28),
    0 8px 18px -6px rgb(var(--v-brand) / 0.45);
  animation: vinyl-spin 9s linear infinite;
  transition: box-shadow 0.3s ease;
}

.vinyl-disc-sm {
  width: 38px;
  height: 38px;
}

.vinyl-disc-pulse {
  box-shadow:
    0 0 0 4px rgb(var(--v-brand) / 0.38),
    0 10px 24px -4px rgb(var(--v-brand) / 0.55);
}

/* 实时主题色切换圆点 */
.palette-dot {
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  border: 2px solid transparent;
  cursor: pointer;
  transition:
    transform 0.16s ease,
    box-shadow 0.16s ease;
}

.palette-dot:hover {
  transform: scale(1.14);
}

.palette-dot.is-active {
  box-shadow:
    0 0 0 2px rgb(var(--v-bg-card)),
    0 0 0 3.5px rgb(var(--v-brand-strong));
}

/* 点歌口令回显栏 */
.stage-order-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 12px;
  background-color: rgb(var(--v-bg-subtle) / 0.85);
  border: 1px solid rgb(var(--v-brand) / 0.2);
}

.stage-dice-btn {
  padding: 4px 10px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background-color: rgb(var(--v-on-brand-bg));
  cursor: pointer;
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.stage-dice-btn:hover {
  opacity: 0.9;
}

.stage-dice-btn:active {
  transform: scale(0.96);
}

/* 底部三张特性小卡 */
.stage-feature-chip {
  padding: 12px 13px;
  border-radius: 14px;
  background-color: rgb(var(--v-bg-card) / 0.72);
  border: 1px solid var(--v-glass-border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.stage-feature-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: rgb(var(--v-brand-strong));
  background-color: rgb(var(--v-brand) / 0.12);
}

/* 右侧表单轻量氛围装饰 */
.login-greeting-pill {
  background-color: var(--ant-color-primary-bg);
  color: var(--ant-color-primary);
  border: 1px solid var(--ant-color-primary-border);
}

.login-mobile-banner {
  background-color: rgb(var(--v-bg-base));
  background-image: radial-gradient(280px circle at 10% 10%, rgb(var(--v-brand) / 0.14), transparent 70%);
}

@keyframes vinyl-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes eq-bounce {
  0%,
  100% {
    transform: scaleY(0.28);
  }
  50% {
    transform: scaleY(1);
  }
}

@keyframes orb-drift {
  0% {
    transform: translate(0, 0) scale(1);
  }
  100% {
    transform: translate(-24px, 20px) scale(1.08);
  }
}

@keyframes marquee-scroll {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}

@keyframes live-ping {
  75%,
  100% {
    transform: scale(2.1);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .stage-orb,
  .stage-marquee-track,
  .vinyl-badge,
  .vinyl-disc,
  .eq-bar,
  .live-dot-ping {
    animation: none;
  }
}
</style>
