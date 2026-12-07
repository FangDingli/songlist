<script setup lang="ts">
import {
  CheckOutlined,
  CopyOutlined,
  EyeOutlined,
  InfoCircleOutlined,
  LinkOutlined,
  MoonOutlined,
  QrcodeOutlined,
  SaveOutlined,
  SunOutlined
} from '@antdv-next/icons'
import { HEX_COLOR_RE, type AvatarLinkTarget } from '@songlist/shared'
import {
  computeViewerTheme,
  formatViewerOrder,
  resolveAvatarLink,
  ViewerAvatar,
  ViewerSongCard,
  type ViewerMeta,
  type ViewerSong
} from '@songlist/viewer-ui'
import { App, type Color, type SegmentedProps } from 'antdv-next'
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import BackgroundUploader from '../components/BackgroundUploader.vue'
import StreamerQrModal from '../components/StreamerQrModal.vue'
import { isDark } from '../composables/useTheme'
import { auth, loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import { clearPreviewDraft, savePreviewDraft } from '../utils/preview-draft'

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

const EMPTY_PLACEHOLDER_PRESETS = ['未知', '待补充', '—'] as const

const PREVIEW_SONGS: ViewerSong[] = [
  { id: 1, title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行/怀旧' },
  { id: 2, title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '日系', paid: '30SC', video: 'BV1xx411c7mD' },
  { id: 3, title: '起风了', singer: '', lang: '', genre: '' }
]

const { message } = App.useApp()
const route = useRoute()
const router = useRouter()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const saving = ref(false)
const qrOpen = ref(false)
const detail = ref<StreamerDetail | null>(null)
const snapshotJson = ref('')

const form = reactive({
  title: '',
  subtitle: '',
  avatar: '',
  avatarManual: false,
  avatarLinkTarget: 'live' as AvatarLinkTarget,
  theme: '',
  themeForced: false,
  orderTemplate: '',
  emptyFieldText: '',
  favicon: '',
  mobileCols: 1 as 1 | 2
})

const showEmptyPlaceholder = ref(false)

const previewMode = ref<'light' | 'dark'>(isDark.value ? 'dark' : 'light')
const previewSelectedIdx = ref(0)
const previewToastVisible = ref(false)
let previewToastTimer: ReturnType<typeof setTimeout> | null = null

const previewDark = computed(() => previewMode.value === 'dark')

const previewModeOptions: SegmentedProps['options'] = [
  { value: 'light', label: '亮色', icon: h(SunOutlined) },
  { value: 'dark', label: '暗黑', icon: h(MoonOutlined) }
]

const avatarTargetOptions: SegmentedProps['options'] = [
  { value: 'live', label: '直播间页面' },
  { value: 'profile', label: '主播主页' }
]

const mobileColsOptions: SegmentedProps['options'] = [
  { value: 1, label: '单列展示（推荐 · 适合多标签）' },
  { value: 2, label: '双列紧凑（一屏看更多）' }
]

const saveLabel = computed(() => (auth.account?.role === 'admin' ? '以管理员身份保存配置' : '保存站点配置'))

const isFormDirty = computed(() => {
  if (!snapshotJson.value) return false
  return JSON.stringify(form) !== snapshotJson.value
})

const viewerTheme = computed(() => computeViewerTheme(form.theme, previewDark.value, form.themeForced))

const colorPickerValue = computed(() => {
  const raw = form.theme.trim()
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw
  return viewerTheme.value.brand.length === 7 ? viewerTheme.value.brand : '#1677FF'
})

const liveRoomId = computed(() => detail.value?.liveroomId?.trim() ?? '')
const liveRoomUrl = computed(() => (liveRoomId.value ? `https://live.bilibili.com/${liveRoomId.value}` : ''))
const profileUrl = computed(() => {
  const uid = detail.value?.account.uid?.trim() ?? ''
  return uid && /^\d+$/.test(uid) ? `https://space.bilibili.com/${uid}` : ''
})

/** 与观众端完全一致的 ViewerMeta 映射，用于驱动实时内嵌预览 */
const previewMeta = computed<ViewerMeta>(() => ({
  title: form.title.trim() || streamerId.value || '主播歌单',
  subtitle: form.subtitle.trim() || '点击卡片复制点歌口令',
  avatar: form.avatar.trim() || undefined,
  avatarManual: form.avatarManual,
  avatarLinkTarget: form.avatarLinkTarget,
  uid: detail.value?.account.uid,
  userProfileUrl: profileUrl.value || undefined,
  liveroomId: liveRoomId.value || undefined,
  liveUrl: liveRoomUrl.value || undefined,
  theme: form.theme.trim() || undefined,
  themeForced: form.themeForced,
  orderTemplate: form.orderTemplate.trim() || undefined,
  emptyFieldText: showEmptyPlaceholder.value ? form.emptyFieldText.trim() || undefined : undefined,
  mobileCols: form.mobileCols,
  bg: {
    desktop: detail.value?.backgrounds?.desktop?.previewUrl,
    mobile: detail.value?.backgrounds?.mobile?.previewUrl
  }
}))

const resolvedAvatarTarget = computed(() => resolveAvatarLink(previewMeta.value))
const previewBgUrl = computed(
  () => detail.value?.backgrounds?.desktop?.previewUrl || detail.value?.backgrounds?.mobile?.previewUrl || ''
)

const activePreviewSong = computed(() => PREVIEW_SONGS[previewSelectedIdx.value] ?? PREVIEW_SONGS[0]!)
const previewCommand = computed(() => formatViewerOrder(activePreviewSong.value, previewMeta.value))

const bgSummaryText = computed(() => {
  const d = Boolean(detail.value?.backgrounds?.desktop)
  const m = Boolean(detail.value?.backgrounds?.mobile)
  if (d && m) return '宽屏 + 窄屏'
  if (d) return '仅宽屏'
  if (m) return '仅窄屏'
  return '未设置'
})

function handleColorChange(value: Color) {
  const hex = value.toHexString?.()
  if (hex) form.theme = hex.toUpperCase()
}

function handlePreviewModeChange(val: string | number) {
  if (val === 'light' || val === 'dark') {
    previewMode.value = val
  }
}

function handleAvatarTargetChange(val: string | number) {
  if (val === 'live' || val === 'profile') {
    form.avatarLinkTarget = val
  }
}

function handleMobileColsChange(val: string | number) {
  if (val === 1 || val === 2) {
    form.mobileCols = val
  }
}

function insertPlaceholder(token: string) {
  const cur = form.orderTemplate.trim()
  form.orderTemplate = cur ? `${cur} ${token}` : `点歌 ${token}`
}

function handleEmptyPlaceholderToggle(checked: unknown) {
  const next = Boolean(checked)
  showEmptyPlaceholder.value = next
  if (next && !form.emptyFieldText.trim()) {
    form.emptyFieldText = '未知'
  } else if (!next) {
    form.emptyFieldText = ''
  }
}

function triggerPreviewSong(idx: number) {
  previewSelectedIdx.value = idx
  previewToastVisible.value = true
  if (previewToastTimer) clearTimeout(previewToastTimer)
  previewToastTimer = setTimeout(() => {
    previewToastVisible.value = false
  }, 1600)
}

function openFullPreviewTab() {
  if (!streamerId.value) return
  savePreviewDraft(streamerId.value, {
    title: form.title.trim() || detail.value?.title || streamerId.value,
    subtitle: form.subtitle.trim() || undefined,
    avatar: form.avatar.trim() || undefined,
    avatarManual: form.avatarManual,
    avatarLinkTarget: form.avatarLinkTarget,
    theme: form.theme.trim() || undefined,
    themeForced: form.themeForced,
    orderTemplate: form.orderTemplate.trim() || undefined,
    emptyFieldText: showEmptyPlaceholder.value ? form.emptyFieldText.trim() || undefined : undefined,
    favicon: form.favicon.trim() || undefined,
    mobileCols: form.mobileCols
  })
  const resolved = router.resolve({
    name: 'streamer-preview',
    params: { id: streamerId.value },
    query: { draft: '1' }
  })
  window.open(resolved.href, '_blank', 'noopener')
}

function fillForm(d: StreamerDetail) {
  detail.value = d
  form.title = d.title
  form.subtitle = d.subtitle ?? ''
  form.avatar = d.avatar ?? ''
  form.avatarManual = d.avatarManual
  form.avatarLinkTarget = d.avatarLinkTarget ?? 'live'
  form.theme = d.theme ?? ''
  form.themeForced = d.themeForced
  form.orderTemplate = d.orderTemplate ?? ''
  form.emptyFieldText = d.emptyFieldText ?? ''
  showEmptyPlaceholder.value = Boolean(d.emptyFieldText?.trim())
  form.favicon = d.favicon ?? ''
  form.mobileCols = d.mobileCols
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
        avatarLinkTarget: form.avatarLinkTarget,
        theme: form.theme.trim() || null,
        themeForced: form.themeForced,
        orderTemplate: form.orderTemplate.trim() || null,
        emptyFieldText: showEmptyPlaceholder.value ? form.emptyFieldText.trim() || null : null,
        favicon: form.favicon.trim() || null,
        mobileCols: form.mobileCols
      })
    )
    fillForm(updated)
    clearPreviewDraft(streamerId.value)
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
  <ASpin :spinning="loading">
    <div class="space-y-5">
      <!-- 页面标头 -->
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div class="console-eyebrow">SITE &amp; THEME · /{{ streamerId }}</div>
          <h1 class="text-xl font-600 a-color-text mt-1 mb-0">站点配置</h1>
          <p class="text-xs a-color-text-secondary mt-1 mb-0">修改标题、头像跳转、主题配色、点歌口令与双端页面背景图</p>
        </div>

        <ASpace :size="8" wrap>
          <ATag v-if="isFormDirty" color="warning" class="m-0!">表单存在未保存修改</ATag>
          <AButton @click="qrOpen = true">
            <template #icon><QrcodeOutlined /></template>
            二维码
          </AButton>
          <AButton @click="openFullPreviewTab">
            <template #icon><EyeOutlined /></template>
            新标签页预览
          </AButton>
        </ASpace>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <!-- 左侧：三组逻辑清晰的配置卡片 -->
        <div class="xl:col-span-7 space-y-4">
          <AForm layout="vertical">
            <!-- 1. 站点名片、头像与跳转行为 -->
            <ACard title="站点名片与头像跳转" size="small" class="mb-4!">
              <div class="space-y-4 p-1">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                  <AFormItem label="歌单标题" required class="mb-3">
                    <AInput v-model:value="form.title" placeholder="如：溪璐Shiro的歌单" :maxlength="100" />
                  </AFormItem>
                  <AFormItem label="副标题（可选）" class="mb-3">
                    <AInput v-model:value="form.subtitle" placeholder="如：点击卡片复制点歌口令" :maxlength="200" />
                  </AFormItem>
                </div>

                <AFormItem label="静态头像 URL（动态头像加载失败时的兜底图）" class="mb-3">
                  <AInput v-model:value="form.avatar" placeholder="https://..." :maxlength="1000" />
                </AFormItem>

                <div
                  class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 flex items-center justify-between gap-4 mb-3"
                >
                  <div>
                    <div class="text-sm font-600 a-color-text">手动固定静态头像</div>
                    <div class="text-xs a-color-text-tertiary mt-0.5">
                      开启后仅使用上方图片地址，不通过 UID 动态获取（如头像获取失败时启用）
                    </div>
                  </div>
                  <ASwitch :checked="form.avatarManual" @change="(v: unknown) => (form.avatarManual = Boolean(v))" />
                </div>

                <AFormItem label="站点 Favicon URL（可选，留空跟随头像）" class="mb-3">
                  <AInput v-model:value="form.favicon" placeholder="https://..." :maxlength="1000" />
                </AFormItem>

                <ADivider class="my-3!" />

                <!-- 直播间 ID（只读展示）与点击头像跳转目标 -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <AFormItem label="B 站直播间 ID（不允许修改）" class="mb-0">
                    <AInput :value="liveRoomId || '暂未配置'" disabled class="font-mono" />
                    <div class="mt-1.5 flex items-center justify-between gap-2 flex-wrap text-xs a-color-text-tertiary">
                      <span>由管理员统一维护</span>
                      <a
                        v-if="liveRoomUrl"
                        :href="liveRoomUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 a-color-primary hover:underline"
                      >
                        <LinkOutlined />
                        <span>打开直播间</span>
                      </a>
                    </div>
                  </AFormItem>

                  <AFormItem label="观众点击头像跳转至" class="mb-0">
                    <ASegmented
                      :value="form.avatarLinkTarget"
                      :options="avatarTargetOptions"
                      block
                      @change="handleAvatarTargetChange"
                    />
                    <div class="mt-1.5 text-xs a-color-text-tertiary">
                      <template v-if="form.avatarLinkTarget === 'live' && !liveRoomUrl">
                        <span class="a-color-warning">尚未配置直播间 ID，观众点击头像将自动回退跳转到主播主页</span>
                      </template>
                      <template v-else-if="resolvedAvatarTarget">
                        <span>当前跳转：</span>
                        <a
                          :href="resolvedAvatarTarget.href"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="font-mono a-color-primary hover:underline break-all"
                        >
                          {{ resolvedAvatarTarget.href }}
                        </a>
                      </template>
                      <template v-else>
                        <span>未检测到可用的 B 站 UID 或直播间 ID</span>
                      </template>
                    </div>
                  </AFormItem>
                </div>
              </div>
            </ACard>

            <!-- 2. 主题配色、移动端排版与点歌口令 -->
            <ACard title="主题配色、排版与点歌口令" size="small" class="mb-4!">
              <div class="space-y-4 p-1">
                <div>
                  <label class="block text-sm font-600 a-color-text mb-1.5">观众端主题种子色</label>
                  <div class="flex flex-wrap items-center gap-2.5">
                    <AColorPicker
                      :value="colorPickerValue"
                      disabledAlpha
                      :presets="COLOR_PRESETS"
                      @change="handleColorChange"
                    />
                    <AInput
                      v-model:value="form.theme"
                      placeholder="#1677FF（留空使用默认）"
                      :maxlength="16"
                      class="w-56 font-mono"
                    />
                    <ATag class="m-0! font-mono">实际主色：{{ viewerTheme.brand }}</ATag>
                  </div>

                  <!-- 明示颜色自动调整与强制原色开关的含义 -->
                  <div
                    class="mt-2.5 rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3 py-2 flex items-start gap-2 text-xs a-color-text-secondary"
                  >
                    <InfoCircleOutlined class="a-color-primary mt-0.5 shrink-0" />
                    <span>
                      系统会对过浅、过亮或饱和度偏低的自定义颜色进行可读性自动微调，以保证按钮与文字在亮/暗模式下清晰可读；但考虑到有的主播有自己的应援色，如不希望系统自动调整主色，可打开下方的「强制保留原色作主色」开关。
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5 mt-2.5 flex-wrap">
                    <span class="text-xs a-color-text-tertiary mr-1">快捷预设：</span>
                    <ATooltip v-for="preset in PRESET_THEMES" :key="preset.hex" :title="`${preset.name} ${preset.hex}`">
                      <AButton
                        size="small"
                        class="w-6! h-6! min-w-0! p-0! rounded-[4px]! inline-flex! items-center justify-center"
                        :style="{
                          backgroundColor: preset.hex,
                          borderColor:
                            viewerTheme.brand.toUpperCase() === preset.hex
                              ? 'var(--ant-color-text)'
                              : 'rgba(0,0,0,0.12)'
                        }"
                        @click="form.theme = preset.hex"
                      >
                        <CheckOutlined
                          v-if="viewerTheme.brand.toUpperCase() === preset.hex"
                          class="text-[10px] text-white"
                        />
                      </AButton>
                    </ATooltip>
                  </div>
                </div>

                <div
                  class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 flex items-center justify-between gap-4"
                >
                  <div>
                    <div class="text-sm font-600 a-color-text">强制保留原色作主色</div>
                  </div>
                  <ASwitch :checked="form.themeForced" @change="(v: unknown) => (form.themeForced = Boolean(v))" />
                </div>

                <div>
                  <label class="block text-sm font-600 a-color-text mb-2">手机端默认卡片列数</label>
                  <ASegmented
                    :value="form.mobileCols"
                    :options="mobileColsOptions"
                    block
                    @change="handleMobileColsChange"
                  />
                </div>

                <ADivider class="my-3!" />

                <AFormItem label="点歌口令模板" class="mb-3">
                  <AInput v-model:value="form.orderTemplate" placeholder="默认点歌 +歌名 +歌手" :maxlength="200" />
                  <div class="flex flex-wrap items-center gap-1.5 mt-2">
                    <span class="text-xs a-color-text-tertiary">插入占位符：</span>
                    <AButton v-for="p in PLACEHOLDERS" :key="p.token" size="small" @click="insertPlaceholder(p.token)">
                      <span>+ {{ p.label }}</span>
                      <span class="font-mono text-[11px] opacity-70 ml-1">{{ p.token }}</span>
                    </AButton>
                  </div>
                </AFormItem>

                <ADivider class="my-3!" />

                <!-- 未填写字段在观众端的占位展示配置 -->
                <div
                  class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-2.5 space-y-2.5"
                >
                  <div class="flex items-center justify-between gap-4">
                    <div>
                      <div class="text-sm font-600 a-color-text">未填信息显示占位文案</div>
                      <div class="text-xs a-color-text-tertiary mt-0.5">
                        关闭时（默认），歌曲未填写的歌手、语种、曲风在观众端直接留空；开启后可自定义统一显示的文案（如「未知」）
                      </div>
                    </div>
                    <ASwitch :checked="showEmptyPlaceholder" @change="handleEmptyPlaceholderToggle" />
                  </div>

                  <div v-if="showEmptyPlaceholder" class="pt-1 border-t a-border-border-secondary space-y-2">
                    <AInput
                      v-model:value="form.emptyFieldText"
                      placeholder="输入空白占位文案，如 未知、待补充、—（留空则不显示）"
                      :maxlength="20"
                      allowClear
                    />
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="text-xs a-color-text-tertiary">快捷填入：</span>
                      <AButton
                        v-for="preset in EMPTY_PLACEHOLDER_PRESETS"
                        :key="preset"
                        size="small"
                        :autoInsertSpace="false"
                        :color="form.emptyFieldText.trim() === preset ? 'primary' : 'default'"
                        :variant="form.emptyFieldText.trim() === preset ? 'solid' : 'outlined'"
                        @click="form.emptyFieldText = preset"
                      >
                        {{ preset }}
                      </AButton>
                    </div>
                  </div>
                </div>
              </div>
            </ACard>
          </AForm>

          <!-- 3. 页面背景图（支持宽屏 / 窄屏独立上传与在线裁剪） -->
          <ACard title="页面背景图（宽屏 / 窄屏独立配置）" size="small">
            <div class="p-1">
              <BackgroundUploader
                :streamerId="streamerId"
                :backgrounds="detail?.backgrounds ?? { desktop: null, mobile: null }"
                @updated="fetchDetail"
              />
            </div>
          </ACard>
        </div>

        <!-- 右侧：与观众端同源的实时预览模拟器 + 保存操作卡 -->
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
              <ASegmented
                :value="previewMode"
                :options="previewModeOptions"
                size="small"
                @change="handlePreviewModeChange"
              />
            </div>

            <!-- 复用 @songlist/viewer-ui 组件与派生色板，确保与真实观众页视觉 100% 同步 -->
            <div
              class="relative overflow-hidden p-4 space-y-3.5 transition-colors duration-200"
              :style="{
                ...viewerTheme.vars,
                backgroundColor: viewerTheme.bgBase,
                color: previewDark ? '#E8ECF2' : '#181C24'
              }"
            >
              <!-- 如已上传背景图，呈现与观众页一致的通透壁纸+轻柔遮罩；无壁纸时渲染柔和主题光晕 -->
              <div
                v-if="previewBgUrl"
                class="pointer-events-none absolute inset-0 bg-cover bg-center opacity-50"
                :style="{ backgroundImage: `url(&quot;${previewBgUrl}&quot;)` }"
              />
              <div
                v-else
                class="pointer-events-none absolute inset-0"
                :style="{
                  backgroundImage:
                    'radial-gradient(280px circle at 10% 10%, rgb(var(--v-brand) / 0.06), transparent 70%), radial-gradient(240px circle at 92% 92%, rgb(var(--v-brand) / 0.04), transparent 70%)'
                }"
              />

              <!-- 主播头卡（同步 ViewerSonglistPage 大圆角磨砂玻璃 + 唱片环头像 + 胶囊徽章） -->
              <div
                class="relative z-10 rounded-[20px] p-4 flex items-center gap-3.5 backdrop-blur-xl"
                :style="{
                  backgroundColor: 'rgb(var(--v-bg-card) / 0.84)',
                  border: '1px solid var(--v-glass-border)',
                  boxShadow: '0 10px 26px -8px rgb(var(--v-brand) / 0.16)'
                }"
              >
                <div
                  class="rounded-full p-2.5px shrink-0"
                  :style="{
                    border: '2.5px solid rgb(var(--v-brand) / 0.45)',
                    boxShadow: '0 0 18px rgb(var(--v-brand) / 0.22)'
                  }"
                >
                  <ViewerAvatar
                    :uid="previewMeta.uid"
                    :avatar="previewMeta.avatar"
                    :avatarManual="previewMeta.avatarManual"
                    :size="48"
                  />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="font-700 text-sm truncate" style="color: rgb(var(--v-text-primary))">
                    {{ previewMeta.title }}
                  </div>
                  <div class="text-xs truncate mt-0.5" style="color: rgb(var(--v-text-secondary))">
                    {{ previewMeta.subtitle }}
                  </div>
                  <div class="mt-2 flex items-center gap-1.5 flex-wrap">
                    <span
                      v-if="resolvedAvatarTarget"
                      class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-700 text-white"
                      :style="{
                        backgroundColor: viewerTheme.onBrandBg,
                        boxShadow: '0 3px 10px -2px rgb(var(--v-brand) / 0.38)'
                      }"
                    >
                      <span>点击头像 → {{ resolvedAvatarTarget.label }}</span>
                    </span>
                    <span
                      class="text-[10px] px-2 py-0.5 rounded-full font-700"
                      style="background: rgb(var(--v-brand) / 0.13); color: rgb(var(--v-brand-strong))"
                    >
                      手机 {{ form.mobileCols }} 列
                    </span>
                  </div>
                </div>
              </div>

              <!-- 真实 ViewerSongCard 预览网格 -->
              <div class="relative z-10 grid gap-3" :class="form.mobileCols === 2 ? 'grid-cols-2' : 'grid-cols-1'">
                <ViewerSongCard
                  v-for="(s, idx) in PREVIEW_SONGS"
                  :key="s.id"
                  :song="s"
                  :no="idx + 1"
                  :dark="previewDark"
                  :cardWidth="form.mobileCols === 2 ? 190 : 380"
                  :emptyFieldText="previewMeta.emptyFieldText"
                  :selected="previewSelectedIdx === idx"
                  :copied="previewSelectedIdx === idx && previewToastVisible"
                  @order="triggerPreviewSong(idx)"
                />
              </div>

              <!-- 实时口令展示条 -->
              <div
                class="relative z-10 rounded-full px-3.5 py-2 text-xs flex items-center justify-between gap-2 backdrop-blur-md"
                :style="{
                  backgroundColor: 'rgb(var(--v-bg-card) / 0.86)',
                  border: '1px solid rgb(var(--v-brand) / 0.28)'
                }"
              >
                <div class="flex items-center gap-1.5 min-w-0">
                  <CopyOutlined class="opacity-65 shrink-0" />
                  <span class="font-mono truncate">{{ previewCommand }}</span>
                </div>
                <span
                  class="text-[11px] font-700 shrink-0"
                  :style="{ color: previewToastVisible ? '#10B981' : viewerTheme.brandStrong }"
                >
                  {{ previewToastVisible ? '已模拟复制' : '实时口令' }}
                </span>
              </div>
            </div>

            <!-- 底部信息与保存/完整预览操作 -->
            <div class="p-4 border-t a-border-border-secondary space-y-3.5 a-bg-container">
              <ADescriptions size="small" :column="3" :colon="false" layout="vertical">
                <ADescriptionsItem label="绑定 UID">
                  <span class="font-mono text-xs tabular-nums">{{ detail?.account.uid ?? '—' }}</span>
                </ADescriptionsItem>
                <ADescriptionsItem label="直播间 ID">
                  <span class="font-mono text-xs tabular-nums">{{ liveRoomId || '未配置' }}</span>
                </ADescriptionsItem>
                <ADescriptionsItem label="背景图">
                  <span class="text-xs">{{ bgSummaryText }}</span>
                </ADescriptionsItem>
              </ADescriptions>

              <div class="flex items-center gap-2">
                <AButton block size="large" @click="openFullPreviewTab">
                  <template #icon><EyeOutlined /></template>
                  全屏预览
                </AButton>
                <AButton type="primary" block size="large" :loading="saving" @click="handleSave">
                  <template #icon><SaveOutlined /></template>
                  {{ saveLabel }}
                </AButton>
              </div>

              <p class="text-[11px] a-color-text-tertiary text-center m-0">
                UID 与直播间 ID 由管理员在账号管理中维护 · 保存后请点击顶部「发布」生效
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>

    <StreamerQrModal
      v-model:open="qrOpen"
      :streamerId="streamerId"
      :title="form.title.trim() || detail?.title || streamerId"
      :theme="form.theme.trim() || detail?.theme"
      :themeForced="form.themeForced"
      :uid="detail?.account.uid"
      :avatar="form.avatar.trim() || detail?.avatar"
      :avatarManual="form.avatarManual"
    />
  </ASpin>
</template>
