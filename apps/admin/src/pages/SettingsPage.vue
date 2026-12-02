<script setup lang="ts">
import {
  CheckOutlined,
  CopyOutlined,
  LinkOutlined,
  MoonOutlined,
  PlusOutlined,
  SaveOutlined,
  SunOutlined
} from '@antdv-next/icons'
import { HEX_COLOR_RE } from '@songlist/shared'
import { App, type Color, type SegmentedProps } from 'antdv-next'
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import BackgroundUploader from '../components/BackgroundUploader.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'
import { isDark } from '../composables/useTheme'
import { auth, loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import { alpha, previewSeed, viewerBgTint, viewerOnBrandBg, viewerStrongText } from '../utils/color'

const PRESET_THEMES = [
  { name: '拂晓蓝（默认）', hex: '#1677FF' },
  { name: '极客蓝', hex: '#2F54EB' },
  { name: '酱紫', hex: '#722ED1' },
  { name: '法式洋红', hex: '#EB2F96' },
  { name: 'B 站粉', hex: '#FB7299' },
  { name: '明青', hex: '#13C2C2' },
  { name: '极光绿', hex: '#52C41A' },
  { name: '日暮橙', hex: '#FA8C16' },
  { name: '金盏黄', hex: '#FAAD14' },
  { name: '火山红', hex: '#FA541C' }
]

const COLOR_PRESETS = [
  {
    label: '推荐歌单主题色',
    colors: PRESET_THEMES.map(t => t.hex)
  }
]

const PLACEHOLDERS = [
  { token: '{title}', label: '歌名' },
  { token: '{singer}', label: '歌手' },
  { token: '{lang}', label: '语种' },
  { token: '{tags}', label: '曲风' }
]

const PREVIEW_SONGS = [
  { no: '01', title: '晴天', singer: '周杰伦', lang: '国语', tags: '流行', paid: '' },
  { no: '02', title: 'Lemon', singer: '米津玄师', lang: '日语', tags: '日系', paid: '30SC' }
]

const { message } = App.useApp()
const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const saving = ref(false)
const detail = ref<StreamerDetail | null>(null)
const snapshotJson = ref('')

const form = reactive({
  title: '',
  subtitle: '',
  avatar: '',
  avatarManual: false,
  theme: '',
  themeForced: false,
  orderTemplate: '',
  liveroomId: '',
  favicon: '',
  mobileCols: 1 as 1 | 2,
  aliases: [] as string[]
})

const aliasInput = ref('')
const previewMode = ref<'light' | 'dark'>(isDark.value ? 'dark' : 'light')
const previewSelectedIdx = ref(0)
const previewToastVisible = ref(false)
let previewToastTimer: ReturnType<typeof setTimeout> | null = null

const previewDark = computed(() => previewMode.value === 'dark')
const previewModeOptions: SegmentedProps['options'] = [
  { value: 'light', label: '亮色', icon: h(SunOutlined) },
  { value: 'dark', label: '暗黑', icon: h(MoonOutlined) }
]

const saveLabel = computed(() => (auth.account?.role === 'admin' ? '以管理员身份保存配置' : '保存站点配置'))

const isFormDirty = computed(() => {
  if (!snapshotJson.value) return false
  return JSON.stringify(form) !== snapshotJson.value
})

const previewColor = computed(() => previewSeed(form.theme, form.themeForced))
const previewBtnBg = computed(() => viewerOnBrandBg(form.theme, form.themeForced))
const previewStrong = computed(() => viewerStrongText(form.theme, previewDark.value, form.themeForced))

const colorPickerValue = computed(() => {
  const raw = form.theme.trim()
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw
  return previewColor.value.length === 7 ? previewColor.value : '#1677FF'
})

const activePreviewSong = computed(() => PREVIEW_SONGS[previewSelectedIdx.value] ?? PREVIEW_SONGS[0]!)

const previewCommand = computed(() => {
  const tpl = form.orderTemplate.trim() || '点歌 {title} {singer}'
  const s = activePreviewSong.value
  return tpl
    .replaceAll('{title}', s.title)
    .replaceAll('{singer}', s.singer)
    .replaceAll('{lang}', s.lang)
    .replaceAll('{tags}', s.tags)
})

const liveRoomUrl = computed(() => {
  const id = form.liveroomId.trim()
  return id ? `https://live.bilibili.com/${id}` : ''
})

function handleColorChange(value: Color) {
  const hex = value.toHexString?.()
  if (hex) form.theme = hex.toUpperCase()
}

function insertPlaceholder(token: string) {
  const cur = form.orderTemplate.trim()
  form.orderTemplate = cur ? `${cur} ${token}` : `点歌 ${token}`
}

function triggerPreviewSong(idx: number) {
  previewSelectedIdx.value = idx
  previewToastVisible.value = true
  if (previewToastTimer) clearTimeout(previewToastTimer)
  previewToastTimer = setTimeout(() => {
    previewToastVisible.value = false
  }, 1600)
}

function fillForm(d: StreamerDetail) {
  detail.value = d
  form.title = d.title
  form.subtitle = d.subtitle ?? ''
  form.avatar = d.avatar ?? ''
  form.avatarManual = d.avatarManual
  form.theme = d.theme ?? ''
  form.themeForced = d.themeForced
  form.orderTemplate = d.orderTemplate ?? ''
  form.liveroomId = d.liveroomId ?? ''
  form.favicon = d.favicon ?? ''
  form.mobileCols = d.mobileCols
  form.aliases = [...d.aliases]
  snapshotJson.value = JSON.stringify(form)
}

async function fetchDetail() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const d = await loadStreamerDetail(streamerId.value)
    fillForm(d)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载站点配置失败')
  } finally {
    loading.value = false
  }
}

function addAlias() {
  const val = aliasInput.value.trim()
  if (!val) return
  if (val.length > 32) {
    message.warning('单个别名不能超过 32 个字符')
    return
  }
  if (form.aliases.some(a => a.toLowerCase() === val.toLowerCase())) {
    message.warning('该别名已在列表中')
    return
  }
  if (form.aliases.length >= 20) {
    message.warning('最多设置 20 个别名')
    return
  }
  form.aliases = [...form.aliases, val]
  aliasInput.value = ''
}

function removeAlias(target: string) {
  form.aliases = form.aliases.filter(a => a !== target)
}

async function handleSave() {
  const title = form.title.trim()
  if (!title) {
    message.warning('歌单标题不能为空')
    return
  }
  if (form.theme.trim() && !HEX_COLOR_RE.test(form.theme.trim())) {
    message.warning('主题色格式必须为十六进制 hex，如 #1677FF')
    return
  }

  saving.value = true
  try {
    const updated = await unwrap(
      eden.api.streamers({ id: streamerId.value }).patch({
        title,
        subtitle: form.subtitle.trim() || null,
        avatar: form.avatar.trim() || null,
        avatarManual: form.avatarManual,
        theme: form.theme.trim() || null,
        themeForced: form.themeForced,
        orderTemplate: form.orderTemplate.trim() || null,
        liveroomId: form.liveroomId.trim() || null,
        favicon: form.favicon.trim() || null,
        mobileCols: form.mobileCols,
        aliases: form.aliases
      })
    )
    fillForm(updated)
    auth.current = updated
    syncStreamerRef(updated.id, { title: updated.title, dirty: updated.dirty })
    message.success('站点配置已保存，请记得点击顶部「发布」同步线上')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存配置失败')
  } finally {
    saving.value = false
  }
}

onBeforeRouteLeave(() => {
  if (!isFormDirty.value) return true
  return window.confirm('当前页面有尚未保存的配置修改，确认离开？')
})

watch(streamerId, () => {
  fetchDetail()
})

onMounted(() => {
  fetchDetail()
})

onBeforeUnmount(() => {
  if (previewToastTimer) clearTimeout(previewToastTimer)
})
</script>

<template>
  <a-spin :spinning="loading">
    <div class="space-y-5">
      <!-- 页面标头 -->
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div class="console-eyebrow">SITE & THEME · /{{ streamerId }}</div>
          <h1 class="text-xl font-600 a-color-text mt-1 mb-0">站点配置</h1>
          <p class="text-xs a-color-text-secondary mt-1 mb-0">
            修改标题、头像、主题配色、点歌口令与页面背景图；保存后需点击顶部「发布」更新观众端静态文件。
          </p>
        </div>

        <a-tag v-if="isFormDirty" color="warning" class="m-0!">表单存在未保存修改</a-tag>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- 左侧：三组逻辑清晰的配置卡片 -->
        <div class="xl:col-span-7 space-y-4">
          <a-form layout="vertical">
            <!-- 1. 站点名片、头像与别名 -->
            <a-card title="站点名片与访问身份" size="small" class="mb-4!">
              <div class="space-y-4 p-1">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                  <a-form-item label="歌单标题" required class="mb-3">
                    <a-input v-model:value="form.title" placeholder="如：溪璐Shiro的歌单" :maxlength="100" />
                  </a-form-item>
                  <a-form-item label="副标题（可选）" class="mb-3">
                    <a-input v-model:value="form.subtitle" placeholder="如：点击卡片复制点歌口令" :maxlength="200" />
                  </a-form-item>
                </div>

                <a-form-item label="静态头像 URL（动态头像加载失败时的兜底图）" class="mb-3">
                  <a-input v-model:value="form.avatar" placeholder="https://..." :maxlength="1000" />
                </a-form-item>

                <div
                  class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 flex items-center justify-between gap-4 mb-3"
                >
                  <div>
                    <div class="text-sm font-600 a-color-text">手动固定静态头像</div>
                    <div class="text-xs a-color-text-tertiary mt-0.5">
                      开启后仅使用上方静态地址，不通过 UID 动态同步（遇 B 站默认无头图时启用）
                    </div>
                  </div>
                  <a-switch v-model:checked="form.avatarManual" />
                </div>

                <a-form-item label="站点 Favicon URL（可选，留空跟随头像）" class="mb-3">
                  <a-input v-model:value="form.favicon" placeholder="https://..." :maxlength="1000" />
                </a-form-item>

                <a-divider class="my-3!" />

                <div>
                  <div class="text-sm font-600 a-color-text mb-1">中文访问别名（全局唯一）</div>
                  <p class="text-xs a-color-text-tertiary mb-2.5">
                    观众访问
                    <code>/别名</code>
                    时直接进入本歌单并保持地址栏不变。
                  </p>

                  <div class="flex flex-wrap gap-1.5 mb-2.5">
                    <a-tag v-for="alias in form.aliases" :key="alias" closable class="m-0!" @close="removeAlias(alias)">
                      /{{ alias }}
                    </a-tag>
                    <span v-if="form.aliases.length === 0" class="text-xs a-color-text-tertiary">暂未配置中文别名</span>
                  </div>

                  <div class="flex gap-2 max-w-360px">
                    <a-input v-model:value="aliasInput" placeholder="输入中文或短别名后回车" @press-enter="addAlias" />
                    <a-button @click="addAlias">
                      <template #icon><PlusOutlined /></template>
                      添加
                    </a-button>
                  </div>
                </div>
              </div>
            </a-card>

            <!-- 2. 主题配色、移动端排版与点歌口令 -->
            <a-card title="主题配色、排版与点歌口令" size="small" class="mb-4!">
              <div class="space-y-4 p-1">
                <div>
                  <label class="block text-sm font-600 a-color-text mb-2">观众端主题种子色</label>
                  <div class="flex flex-wrap items-center gap-2.5">
                    <a-color-picker
                      :value="colorPickerValue"
                      disabled-alpha
                      :presets="COLOR_PRESETS"
                      @change="handleColorChange"
                    />
                    <a-input
                      v-model:value="form.theme"
                      placeholder="#1677FF（留空使用默认）"
                      :maxlength="16"
                      class="w-56 font-mono"
                    />
                    <a-tag class="m-0! font-mono">实际生效：{{ previewColor }}</a-tag>
                  </div>

                  <div class="flex items-center gap-1.5 mt-2.5 flex-wrap">
                    <span class="text-xs a-color-text-tertiary mr-1">快捷预设：</span>
                    <button
                      v-for="preset in PRESET_THEMES"
                      :key="preset.hex"
                      type="button"
                      class="w-5.5 h-5.5 rounded-[4px] border cursor-pointer inline-flex items-center justify-center transition-opacity"
                      :class="
                        previewColor.toUpperCase() === preset.hex
                          ? 'a-border-text opacity-100'
                          : 'a-border-border-secondary opacity-85 hover:opacity-100'
                      "
                      :style="{ backgroundColor: preset.hex }"
                      :title="`${preset.name} ${preset.hex}`"
                      @click="form.theme = preset.hex"
                    >
                      <CheckOutlined v-if="previewColor.toUpperCase() === preset.hex" class="text-[10px] text-white" />
                    </button>
                  </div>
                </div>

                <div
                  class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 flex items-center justify-between gap-4"
                >
                  <div>
                    <div class="text-sm font-600 a-color-text">强制保留原色作主色</div>
                    <div class="text-xs a-color-text-tertiary mt-0.5">
                      开启后不对浅淡色做压深调整，品牌主色按原样呈现（文字对比度仍由观众端自动保障）
                    </div>
                  </div>
                  <a-switch v-model:checked="form.themeForced" />
                </div>

                <div>
                  <label class="block text-sm font-600 a-color-text mb-2">手机端默认卡片列数</label>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      class="text-left p-3 rounded-[6px] border cursor-pointer transition-colors"
                      :class="
                        form.mobileCols === 1
                          ? 'a-bg-primary-bg a-border-primary'
                          : 'a-bg-container a-border-border-secondary hover:a-border-border'
                      "
                      @click="form.mobileCols = 1"
                    >
                      <div class="flex items-center justify-between mb-2">
                        <span class="text-sm font-600 a-color-text">单列展示（推荐）</span>
                        <span class="text-[11px] a-color-text-tertiary">适合多标签</span>
                      </div>
                      <div class="space-y-1.5">
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                      </div>
                    </button>

                    <button
                      type="button"
                      class="text-left p-3 rounded-[6px] border cursor-pointer transition-colors"
                      :class="
                        form.mobileCols === 2
                          ? 'a-bg-primary-bg a-border-primary'
                          : 'a-bg-container a-border-border-secondary hover:a-border-border'
                      "
                      @click="form.mobileCols = 2"
                    >
                      <div class="flex items-center justify-between mb-2">
                        <span class="text-sm font-600 a-color-text">双列紧凑</span>
                        <span class="text-[11px] a-color-text-tertiary">一屏看更多</span>
                      </div>
                      <div class="grid grid-cols-2 gap-1.5">
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                        <div class="h-3 rounded-[2px] a-bg-container border a-border-border-secondary" />
                      </div>
                    </button>
                  </div>
                </div>

                <a-divider class="my-3!" />

                <a-form-item label="点歌口令模板" class="mb-3">
                  <a-input v-model:value="form.orderTemplate" placeholder="点歌 {title} {singer}" :maxlength="200" />
                  <div class="flex flex-wrap items-center gap-1.5 mt-2">
                    <span class="text-xs a-color-text-tertiary">插入占位符：</span>
                    <button
                      v-for="p in PLACEHOLDERS"
                      :key="p.token"
                      type="button"
                      class="filter-chip h-24px! px-2!"
                      @click="insertPlaceholder(p.token)"
                    >
                      <span>+ {{ p.label }}</span>
                      <span class="font-mono text-[11px] opacity-75">{{ p.token }}</span>
                    </button>
                  </div>
                </a-form-item>

                <a-form-item label="B 站直播间 ID（发布时自动派生 liveUrl）" class="mb-0">
                  <a-input
                    v-model:value="form.liveroomId"
                    inputmode="numeric"
                    placeholder="如 32408436"
                    :maxlength="32"
                  />
                  <div v-if="liveRoomUrl" class="mt-2">
                    <a
                      :href="liveRoomUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="bili-chip font-mono text-xs!"
                    >
                      <LinkOutlined />
                      <span>{{ liveRoomUrl }}</span>
                    </a>
                  </div>
                </a-form-item>
              </div>
            </a-card>
          </a-form>

          <!-- 3. 页面背景图 -->
          <a-card title="页面背景图（独立上传生效）" size="small">
            <div class="p-1">
              <BackgroundUploader
                :streamer-id="streamerId"
                :background="detail?.background ?? null"
                @updated="fetchDetail"
              />
            </div>
          </a-card>
        </div>

        <!-- 右侧：真实观众端预览模拟器 + 保存操作卡 -->
        <aside class="xl:col-span-5 xl:sticky xl:top-20 space-y-4">
          <div class="console-panel overflow-hidden">
            <!-- 预览顶栏 -->
            <div
              class="px-4 py-2.5 a-bg-fill-quaternary border-b a-border-border-secondary flex items-center justify-between gap-2"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-xs font-600 a-color-text shrink-0">观众端实时预览</span>
                <code class="truncate">/{{ streamerId }}</code>
              </div>
              <a-segmented v-model:value="previewMode" :options="previewModeOptions" size="small" />
            </div>

            <!-- 真实观众端配色模拟视口（复用观众站 --bg-base / --on-brand-bg / --brand-strong 派生公式） -->
            <div
              class="p-4 space-y-3.5 transition-colors duration-200"
              :style="{
                backgroundColor: viewerBgTint(form.theme, previewDark, form.themeForced),
                color: previewDark ? '#E2E6EB' : '#1F1F1F'
              }"
            >
              <!-- 主播头卡 -->
              <div
                class="rounded-[8px] p-3.5 flex items-center gap-3"
                :style="{
                  backgroundColor: previewDark ? '#161B28' : '#FFFFFF',
                  border: `1px solid ${previewDark ? '#424242' : alpha(previewColor, 0.25)}`
                }"
              >
                <StreamerAvatar
                  :uid="detail?.account.uid"
                  :avatar="form.avatar"
                  :avatar-manual="form.avatarManual"
                  :title="form.title || streamerId"
                  :theme="previewColor"
                  :size="44"
                />
                <div class="min-w-0 flex-1">
                  <div class="font-600 text-sm truncate" :style="{ color: previewDark ? '#E2E6EB' : '#1F1F1F' }">
                    {{ form.title || streamerId }}
                  </div>
                  <div class="text-xs truncate mt-0.5" :style="{ color: previewDark ? '#A6ADB4' : '#595959' }">
                    {{ form.subtitle || '点击卡片复制点歌口令' }}
                  </div>
                  <div v-if="form.liveroomId.trim()" class="mt-1.5">
                    <span
                      class="inline-flex items-center px-1.5 py-0.5 rounded-[4px] text-[10px] font-600 text-white"
                      :style="{ backgroundColor: previewBtnBg }"
                    >
                      直播间 {{ form.liveroomId.trim() }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- 模拟筛选条 -->
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="px-2 py-0.5 rounded-[4px] text-[11px] font-600 text-white"
                  :style="{ backgroundColor: previewBtnBg }"
                >
                  全部歌曲
                </span>
                <span
                  class="px-2 py-0.5 rounded-[4px] text-[11px]"
                  :style="{
                    backgroundColor: previewDark ? '#161B28' : '#FFFFFF',
                    color: previewDark ? '#A6ADB4' : '#595959'
                  }"
                >
                  国语
                </span>
                <span
                  class="px-2 py-0.5 rounded-[4px] text-[11px]"
                  :style="{
                    backgroundColor: previewDark ? '#161B28' : '#FFFFFF',
                    color: previewDark ? '#A6ADB4' : '#595959'
                  }"
                >
                  流行
                </span>
                <span class="ml-auto text-[11px] opacity-65">手机端 {{ form.mobileCols }} 列</span>
              </div>

              <!-- 歌卡预览网格（随 mobileCols 切换 1/2 列） -->
              <div class="grid gap-2.5" :class="form.mobileCols === 2 ? 'grid-cols-2' : 'grid-cols-1'">
                <button
                  v-for="(s, idx) in PREVIEW_SONGS"
                  :key="s.title"
                  type="button"
                  class="relative overflow-hidden text-left rounded-[8px] p-3 border cursor-pointer transition-colors"
                  :style="{
                    backgroundColor: previewDark ? '#161B28' : '#FFFFFF',
                    borderColor: previewSelectedIdx === idx ? previewColor : previewDark ? '#424242' : '#D9D9D9'
                  }"
                  @click="triggerPreviewSong(idx)"
                >
                  <span
                    class="pointer-events-none select-none absolute right-2.5 bottom-1 text-26px leading-none font-600 tabular-nums opacity-[0.07]"
                    :style="{ color: previewDark ? '#E2E6EB' : '#1F1F1F' }"
                  >
                    {{ s.no }}
                  </span>

                  <div class="relative z-10 flex items-center justify-between gap-1.5">
                    <span class="font-600 text-xs truncate" :style="{ color: previewDark ? '#E2E6EB' : '#1F1F1F' }">
                      {{ s.title }}
                    </span>
                    <div class="flex items-center gap-1 shrink-0">
                      <span class="text-[11px] font-600" :style="{ color: previewStrong }">{{ s.lang }}</span>
                      <span v-if="s.paid" class="text-[10px] font-600" style="color: #ff4d4f">{{ s.paid }}</span>
                    </div>
                  </div>
                  <div
                    class="relative z-10 text-[11px] truncate mt-1"
                    :style="{ color: previewDark ? '#A6ADB4' : '#595959' }"
                  >
                    {{ s.singer }}
                  </div>
                  <div class="relative z-10 mt-2">
                    <span
                      class="text-[10px] px-1.5 py-0.5 rounded-[4px] font-600"
                      :style="{
                        backgroundColor: alpha(previewColor, previewDark ? 0.2 : 0.12),
                        color: previewStrong
                      }"
                    >
                      {{ s.tags }}
                    </span>
                  </div>
                </button>
              </div>

              <!-- 实时口令展示条 -->
              <div
                class="rounded-[6px] px-3 py-2 text-xs flex items-center justify-between gap-2 border border-dashed"
                :style="{
                  backgroundColor: previewDark ? '#161B28' : '#FFFFFF',
                  borderColor: alpha(previewColor, 0.5)
                }"
              >
                <div class="flex items-center gap-1.5 min-w-0">
                  <CopyOutlined class="opacity-60 shrink-0" />
                  <span class="font-mono truncate">{{ previewCommand }}</span>
                </div>
                <span
                  class="text-[11px] font-600 shrink-0"
                  :style="{ color: previewToastVisible ? '#52C41A' : previewStrong }"
                >
                  {{ previewToastVisible ? '已模拟复制' : '实时口令' }}
                </span>
              </div>
            </div>

            <!-- 底部信息与保存按钮 -->
            <div class="p-4 border-t a-border-border-secondary space-y-3.5 a-bg-container">
              <a-descriptions size="small" :column="3" :colon="false" layout="vertical">
                <a-descriptions-item label="绑定 UID">
                  <span class="font-mono text-xs tabular-nums">{{ detail?.account.uid ?? '—' }}</span>
                </a-descriptions-item>
                <a-descriptions-item label="背景图">
                  <span class="text-xs">{{ detail?.background ? '已配置' : '未设置' }}</span>
                </a-descriptions-item>
                <a-descriptions-item label="中文别名">
                  <span class="text-xs tabular-nums">{{ form.aliases.length }} 个</span>
                </a-descriptions-item>
              </a-descriptions>

              <a-button type="primary" block size="large" :loading="saving" @click="handleSave">
                <template #icon><SaveOutlined /></template>
                {{ saveLabel }}
              </a-button>

              <p class="text-[11px] a-color-text-tertiary text-center m-0">
                UID 归属由管理员在账号管理中维护 · 保存后请点击顶部「发布」生效
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </a-spin>
</template>
