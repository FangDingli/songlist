<script setup lang="ts">
import { AppstoreOutlined, BulbOutlined, PlusOutlined, SearchOutlined, WarningOutlined } from '@antdv-next/icons'
import { DEFAULT_QUICK_GENRES, isBlankOrUnknown, PRESET_GENRE_GROUPS, PRESET_LANGUAGES } from '@songlist/shared'
import { computeViewerTheme, ViewerSongCard, type ViewerSong } from '@songlist/viewer-ui'
import { App, type SegmentedProps } from 'antdv-next'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { isDark } from '../composables/useTheme'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'

export interface SongItem {
  id: number
  position: number
  title: string
  singer: string
  lang: string
  genre: string
  sc: string | null
  paid: string | null
  remark: string | null
  video: string | null
  source: string
  fieldProvenance: Record<string, string>
  deletedAt: string | null
  updatedAt: string
}

export interface SongLookupSuggestion {
  title: string
  singer: string
  lang: string
  genre: string
  occurrences: number
}

const DEFAULT_LANGS = ['国语', '粤语', '英语', '日语', '韩语', '纯音乐']

const props = withDefaults(
  defineProps<{
    open: boolean
    streamerId: string
    editingSong: SongItem | null
    /** 当前主播按展示顺序排列的有效歌曲列表（用于新增歌曲时预览指定行号） */
    activeSongs?: SongItem[]
    /** 已按当前主播曲库出现频次从高到低排好序的语种列表 */
    suggestedLangs?: string[]
    /** 已按当前主播曲库出现频次从高到低排好序的曲风列表 */
    suggestedGenres?: string[]
    langCounts?: Record<string, number>
    genreCounts?: Record<string, number>
  }>(),
  {
    activeSongs: () => [],
    suggestedLangs: () => [],
    suggestedGenres: () => [],
    langCounts: () => ({}),
    genreCounts: () => ({})
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: []
}>()

const { message } = App.useApp()
const saving = ref(false)
const langPickerOpen = ref(false)
const genrePickerOpen = ref(false)
const genreSearch = ref('')
const genreGroupFilter = ref<string>('all')

const lookupLoading = ref(false)
const lookupExistsInOwn = ref(false)
const lookupSuggestions = ref<SongLookupSuggestion[]>([])
const lookupDismissed = ref(false)
const lastQueriedTitle = ref('')
let lookupSeq = 0
let lookupTimer: ReturnType<typeof setTimeout> | null = null

type InsertPositionMode = 'end' | 'start' | 'after'

const form = reactive({
  title: '',
  singer: '',
  lang: '',
  genre: '',
  paid: '',
  video: '',
  remark: '',
  insertPosition: 'end' as InsertPositionMode,
  insertAfterRow: 1
})

const insertPositionOptions = computed<SegmentedProps['options']>(() => [
  { value: 'end', label: '末尾（默认）' },
  { value: 'start', label: '开头' },
  { value: 'after', label: '指定行后', disabled: props.activeSongs.length === 0 }
])

const targetRowSong = computed(() => {
  if (form.insertPosition !== 'after' || props.activeSongs.length === 0) return null
  const idx = Math.max(1, Math.min(props.activeSongs.length, Math.floor(form.insertAfterRow || 1))) - 1
  return props.activeSongs[idx] ?? null
})

function handleInsertPositionChange(val: string | number) {
  if (val === 'end' || val === 'start' || val === 'after') {
    form.insertPosition = val
    if (val === 'after' && props.activeSongs.length > 0) {
      form.insertAfterRow = Math.max(1, Math.min(props.activeSongs.length, form.insertAfterRow || 1))
    }
  }
}

const isEdit = computed(() => props.editingSong !== null)
const okText = computed(() => (auth.account?.role === 'admin' ? '以管理员身份保存' : '保存'))

const currentEmptyFieldText = computed(() =>
  auth.current?.id === props.streamerId ? (auth.current.emptyFieldText ?? '') : ''
)

/** 过滤掉历史「未知」占位后的本歌单高频语种（按频次从高到低） */
const streamerLangs = computed(() => props.suggestedLangs.filter(l => !isBlankOrUnknown(l)))

/** 过滤掉历史「未知」占位后的本歌单高频曲风（按频次从高到低） */
const streamerGenres = computed(() => props.suggestedGenres.filter(g => !isBlankOrUnknown(g)))

/** 表单外露快捷语种：优先本歌单高频项，不足 6 个时用默认语种补齐 */
const quickLangs = computed(() => {
  const merged = [...streamerLangs.value, ...DEFAULT_LANGS]
  return [...new Set(merged)].slice(0, 6)
})

/** 表单外露快捷曲风：优先本歌单高频项，不足 10 个时用常用曲风补齐 */
const quickGenres = computed(() => {
  const merged = [...streamerGenres.value, ...DEFAULT_QUICK_GENRES]
  return [...new Set(merged)].slice(0, 10)
})

const genreGroupOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: '全部分类' },
  ...PRESET_GENRE_GROUPS.map(g => ({ value: g.label, label: g.label }))
])

const selectedLangTokens = computed(() => parseTokens('lang'))
const selectedGenreTokens = computed(() => parseTokens('genre'))

const normalizedGenreSearch = computed(() => genreSearch.value.trim().toLowerCase())

const filteredStreamerGenres = computed(() => {
  const kw = normalizedGenreSearch.value
  if (!kw) return streamerGenres.value
  return streamerGenres.value.filter(g => g.toLowerCase().includes(kw))
})

const filteredGenreGroups = computed(() => {
  const kw = normalizedGenreSearch.value
  const activeGroup = genreGroupFilter.value
  return PRESET_GENRE_GROUPS.filter(g => activeGroup === 'all' || g.label === activeGroup)
    .map(g => ({
      label: g.label,
      items: kw ? g.items.filter(item => item.toLowerCase().includes(kw)) : g.items
    }))
    .filter(g => g.items.length > 0)
})

const canQuickAddSearchGenre = computed(() => {
  const kw = genreSearch.value.trim()
  if (!kw || isBlankOrUnknown(kw)) return false
  return !hasToken('genre', kw)
})

const previewTheme = computed(() =>
  computeViewerTheme(
    auth.current?.id === props.streamerId ? auth.current.theme : null,
    isDark.value,
    auth.current?.id === props.streamerId ? auth.current.themeForced : false
  )
)

const previewSong = computed<ViewerSong>(() => ({
  id: props.editingSong?.id ?? 1,
  title: form.title.trim() || '在这里输入歌名...',
  singer: form.singer.trim(),
  lang: form.lang.trim(),
  genre: form.genre.trim(),
  paid: form.paid.trim() || undefined,
  video: form.video.trim() || undefined,
  remark: form.remark.trim() || undefined
}))

function parseTokens(field: 'lang' | 'genre'): string[] {
  const re = field === 'lang' ? /[;；,，、/+＋]/ : /[;；,，、/]/
  return [
    ...new Set(
      form[field]
        .split(re)
        .map(s => s.trim())
        .filter(Boolean)
    )
  ]
}

function appendToken(field: 'lang' | 'genre', token: string) {
  const cur = parseTokens(field).filter(x => !isBlankOrUnknown(x))
  if (cur.includes(token)) {
    form[field] = cur.filter(x => x !== token).join('/')
  } else {
    form[field] = [...cur, token].join('/')
  }
}

function removeToken(field: 'lang' | 'genre', token: string) {
  const cur = parseTokens(field)
  form[field] = cur.filter(x => x !== token).join('/')
}

function hasToken(field: 'lang' | 'genre', token: string): boolean {
  return parseTokens(field).includes(token)
}

function handleGenreGroupChange(val: string | number) {
  genreGroupFilter.value = String(val)
}

function addSearchedGenre() {
  const kw = genreSearch.value.trim()
  if (!kw || isBlankOrUnknown(kw)) return
  if (!hasToken('genre', kw)) {
    appendToken('genre', kw)
  }
  genreSearch.value = ''
}

function clearLookupTimer() {
  if (lookupTimer !== null) {
    clearTimeout(lookupTimer)
    lookupTimer = null
  }
}

function resetLookupState() {
  clearLookupTimer()
  lookupSeq++
  lookupLoading.value = false
  lookupExistsInOwn.value = false
  lookupSuggestions.value = []
  lookupDismissed.value = false
  lastQueriedTitle.value = ''
}

async function runTitleLookup(rawTitle: string) {
  const trimmed = rawTitle.trim()
  if (!props.open || isEdit.value || !props.streamerId || !trimmed) {
    resetLookupState()
    return
  }
  if (trimmed === lastQueriedTitle.value) return

  const seq = ++lookupSeq
  lastQueriedTitle.value = trimmed
  lookupLoading.value = true
  try {
    const res = await unwrap(
      eden.api.streamers({ id: props.streamerId }).songs.lookup.get({
        query: { title: trimmed }
      })
    )
    if (seq !== lookupSeq || !props.open || isEdit.value) return
    lookupExistsInOwn.value = res.existsInOwn
    lookupSuggestions.value = res.items as SongLookupSuggestion[]
  } catch {
    if (seq !== lookupSeq) return
    lookupExistsInOwn.value = false
    lookupSuggestions.value = []
  } finally {
    if (seq === lookupSeq) {
      lookupLoading.value = false
    }
  }
}

function handleTitleBlur() {
  if (isEdit.value) return
  const trimmed = form.title.trim()
  clearLookupTimer()
  if (!trimmed) {
    resetLookupState()
    return
  }
  if (trimmed !== lastQueriedTitle.value) {
    void runTitleLookup(trimmed)
  }
}

function applyLookupSuggestion(item: SongLookupSuggestion) {
  const filled: string[] = []
  if (item.singer) {
    form.singer = item.singer
    filled.push('歌手')
  }
  if (item.lang) {
    form.lang = item.lang
    filled.push('语种')
  }
  if (item.genre) {
    form.genre = item.genre
    filled.push('曲风')
  }
  lookupDismissed.value = true
  if (filled.length > 0) {
    message.success(`已自动填充：${filled.join('、')}`)
  }
}

watch(
  () => [props.open, props.editingSong] as const,
  ([isOpen, song]) => {
    resetLookupState()
    if (!isOpen) {
      langPickerOpen.value = false
      genrePickerOpen.value = false
      return
    }
    if (song) {
      form.title = song.title
      form.singer = song.singer
      form.lang = song.lang
      form.genre = song.genre
      // 兼容旧数据仅填 sc 未填 paid 的情况，编辑时自动并入统一付费标记
      const legacyPaid = song.paid?.trim() || (song.sc?.trim() && song.sc.trim() !== '0' ? `${song.sc.trim()}SC` : '')
      form.paid = legacyPaid
      form.video = song.video ?? ''
      form.remark = song.remark ?? ''
    } else {
      form.title = ''
      form.singer = ''
      form.lang = ''
      form.genre = ''
      form.paid = ''
      form.video = ''
      form.remark = ''
      form.insertPosition = 'end'
      form.insertAfterRow = 1
    }
  },
  { immediate: true }
)

watch(
  () => form.title,
  val => {
    if (!props.open || isEdit.value) return
    const trimmed = val.trim()
    lookupDismissed.value = false
    clearLookupTimer()
    if (!trimmed) {
      resetLookupState()
      return
    }
    if (trimmed === lastQueriedTitle.value) return
    lookupTimer = setTimeout(() => {
      lookupTimer = null
      void runTitleLookup(trimmed)
    }, 350)
  }
)

onBeforeUnmount(() => {
  clearLookupTimer()
})

watch(genrePickerOpen, isOpen => {
  if (isOpen) {
    genreSearch.value = ''
    genreGroupFilter.value = 'all'
  }
})

async function handleOk() {
  const title = form.title.trim()
  if (!title) {
    message.warning('请输入歌名')
    return
  }

  saving.value = true
  try {
    const basePayload = {
      title,
      singer: form.singer.trim(),
      lang: form.lang.trim(),
      genre: form.genre.trim(),
      sc: null,
      paid: form.paid.trim() || null,
      video: form.video.trim() || null,
      remark: form.remark.trim() || null
    }

    const createPayload = {
      ...basePayload,
      insertPosition: form.insertPosition,
      ...(form.insertPosition === 'after'
        ? { insertAfterRow: Math.max(1, Math.floor(Number(form.insertAfterRow) || 1)) }
        : {})
    }

    const res = props.editingSong
      ? await unwrap(
          eden.api
            .streamers({ id: props.streamerId })
            .songs({ songId: String(props.editingSong.id) })
            .patch(basePayload)
        )
      : await unwrap(eden.api.streamers({ id: props.streamerId }).songs.post(createPayload))

    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})

    if (res.warnings.length > 0) {
      message.warning(`已保存「${title}」，但歌单中存在同名歌曲，请注意核对`)
    } else {
      message.success(
        isEdit.value ? '歌曲已更新，记得点击顶部「发布」同步线上' : '歌曲已添加，记得点击顶部「发布」同步线上'
      )
    }

    emit('update:open', false)
    emit('saved')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存歌曲失败')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AModal
    :open="open"
    :title="isEdit ? '编辑歌曲' : '新增歌曲'"
    :okText="okText"
    cancelText="取消"
    :confirmLoading="saving"
    :width="690"
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleOk"
  >
    <div class="pt-2 space-y-4">
      <!-- 复用 @songlist/viewer-ui 真实 ViewerSongCard，与观众端线上渲染保持 100% 一致 -->
      <div
        class="rounded-[16px] border a-border-border-secondary p-4 transition-colors"
        :style="{
          ...previewTheme.vars,
          backgroundColor: previewTheme.bgBase,
          backgroundImage:
            'radial-gradient(240px circle at 12% 12%, rgb(var(--v-brand) / 0.06), transparent 72%), radial-gradient(220px circle at 92% 92%, rgb(var(--v-brand) / 0.04), transparent 72%)'
        }"
      >
        <div class="flex items-center justify-between text-[11px] mb-2.5" style="color: rgb(var(--v-text-tertiary))">
          <span class="font-600">观众端歌卡实时预览</span>
          <span v-if="currentEmptyFieldText">未填项占位：{{ currentEmptyFieldText }}</span>
          <span v-else>未填项在观众端默认留空</span>
        </div>

        <ViewerSongCard
          :song="previewSong"
          :no="1"
          :dark="isDark"
          :cardWidth="460"
          :emptyFieldText="currentEmptyFieldText"
          inlineRemark
        />
      </div>

      <AForm layout="horizontal" :labelCol="{ span: 4 }">
        <AFormItem label="歌名" required class="mb-3">
          <AInput v-model:value="form.title" placeholder="必填，如 月牙湾" :maxlength="200" @blur="handleTitleBlur" />

          <!-- 新增模式：同名歌曲自动提示与一键填充 -->
          <div v-if="!isEdit" class="space-y-1.5">
            <div v-if="lookupExistsInOwn" class="mt-1.5 flex items-center gap-1.5 text-xs a-color-warning">
              <WarningOutlined class="shrink-0" />
              <span>当前歌单中已有同名歌曲，请注意避免重复添加</span>
            </div>

            <div
              v-if="!lookupDismissed && lookupSuggestions.length > 0"
              class="mt-1.5 rounded-[6px] border a-border-primary-border a-bg-primary-bg px-3 py-2 space-y-1.5"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="inline-flex items-center gap-1.5 font-500 a-color-text">
                  <BulbOutlined class="a-color-primary shrink-0" />
                  曲库中查到同名歌曲，点击可自动填充歌手 / 语种 / 曲风：
                </span>
                <AButton size="small" type="link" class="px-1! h-auto! text-xs!" @click="lookupDismissed = true">
                  收起
                </AButton>
              </div>

              <div class="space-y-1">
                <div
                  v-for="(item, idx) in lookupSuggestions"
                  :key="`${item.singer}-${item.lang}-${item.genre}-${idx}`"
                  role="button"
                  tabindex="0"
                  class="rounded border a-border-border-secondary a-bg-container hover:a-border-primary px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  @click="applyLookupSuggestion(item)"
                  @keydown.enter.prevent="applyLookupSuggestion(item)"
                >
                  <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span class="font-500 a-color-text">{{ item.singer || '未填歌手' }}</span>
                    <ATag v-if="item.lang" class="m-0!">{{ item.lang }}</ATag>
                    <ATag v-if="item.genre" class="m-0!">{{ item.genre }}</ATag>
                    <span v-if="item.occurrences > 1" class="text-[11px] a-color-text-tertiary tabular-nums">
                      （{{ item.occurrences }} 条记录）
                    </span>
                  </div>
                  <span class="a-color-primary font-500 shrink-0">点击填充</span>
                </div>
              </div>
            </div>

            <div v-else-if="lookupLoading && form.title.trim()" class="mt-1 text-[11px] a-color-text-tertiary">
              正在查询同名歌曲信息...
            </div>
          </div>
        </AFormItem>

        <AFormItem label="歌手" class="mb-3">
          <AInput v-model:value="form.singer" placeholder="允许多歌手" :maxlength="500" />
        </AFormItem>

        <AFormItem label="语种" class="mb-3">
          <AInput v-model:value="form.lang" placeholder="如 国语、日语、国语/英语" :maxlength="100" />
          <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
            <AButton
              v-for="l in quickLangs"
              :key="l"
              size="small"
              :autoInsertSpace="false"
              :color="hasToken('lang', l) ? 'primary' : 'default'"
              :variant="hasToken('lang', l) ? 'solid' : 'outlined'"
              @click="appendToken('lang', l)"
            >
              {{ l }}
            </AButton>
            <AButton size="small" type="dashed" :autoInsertSpace="false" @click="langPickerOpen = true">
              <template #icon><AppstoreOutlined /></template>
              更多
            </AButton>
          </div>
        </AFormItem>

        <AFormItem label="曲风标签" class="mb-3">
          <AInput
            v-model:value="form.genre"
            placeholder="如 流行/怀旧/摇滚, 多标签可用斜杠 / 顿号 / 逗号分隔"
            :maxlength="200"
          />
          <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
            <AButton
              v-for="g in quickGenres"
              :key="g"
              size="small"
              :autoInsertSpace="false"
              :color="hasToken('genre', g) ? 'primary' : 'default'"
              :variant="hasToken('genre', g) ? 'solid' : 'outlined'"
              @click="appendToken('genre', g)"
            >
              {{ g }}
            </AButton>
            <AButton size="small" type="dashed" :autoInsertSpace="false" @click="genrePickerOpen = true">
              <template #icon><AppstoreOutlined /></template>
              更多
            </AButton>
          </div>
        </AFormItem>

        <AFormItem label="付费标记" class="mb-3">
          <AInput
            v-model:value="form.paid"
            placeholder="如 30SC、舰长、提督、具体礼物名称，留空免费"
            :maxlength="200"
          />
        </AFormItem>

        <AFormItem label="歌切 BV 号" class="mb-3">
          <AInput v-model:value="form.video" placeholder="可选" :maxlength="200" />
        </AFormItem>

        <AFormItem v-if="!isEdit" label="歌曲插入位置" class="mb-3">
          <div class="space-y-2">
            <ASegmented
              :value="form.insertPosition"
              :options="insertPositionOptions"
              size="small"
              @change="handleInsertPositionChange"
            />
            <div v-if="form.insertPosition === 'after'" class="flex flex-wrap items-center gap-2 text-xs">
              <span class="a-color-text-secondary">插入到第</span>
              <AInputNumber
                :value="form.insertAfterRow"
                :min="1"
                :max="Math.max(1, activeSongs.length)"
                :precision="0"
                size="small"
                class="w-24!"
                @update:value="(v: number | string | null) => (form.insertAfterRow = Number(v) || 1)"
              />
              <span class="a-color-text-secondary">行后面（共 {{ activeSongs.length }} 首）</span>
              <span v-if="targetRowSong" class="a-color-primary truncate max-w-220px">
                → 将排在「{{ targetRowSong.title }}」之后
              </span>
            </div>
          </div>
        </AFormItem>

        <AFormItem label="备注（可选）" class="mb-0">
          <ATextarea
            :value="form.remark"
            :rows="2"
            placeholder="演唱说明、歌曲信息、升降调备注等"
            :maxlength="1000"
            @update:value="(v: unknown) => (form.remark = String(v ?? ''))"
          />
        </AFormItem>
      </AForm>
    </div>
  </AModal>

  <!-- 更多语种选择弹窗 -->
  <AModal v-model:open="langPickerOpen" title="选择歌曲语种" :width="520" :footer="null" centered>
    <div class="pt-2 space-y-4">
      <div
        class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-h-38px"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs a-color-text-tertiary">已选：</span>
          <template v-if="selectedLangTokens.length > 0">
            <ATag
              v-for="t in selectedLangTokens"
              :key="`sel-lang-${t}`"
              color="processing"
              closable
              class="m-0!"
              @close="removeToken('lang', t)"
            >
              {{ t }}
            </ATag>
          </template>
          <span v-else class="text-xs a-color-text-tertiary">暂未选择（点击下方按钮可多选）</span>
        </div>
        <AButton
          v-if="selectedLangTokens.length > 0"
          size="small"
          type="link"
          class="px-1! text-xs!"
          @click="form.lang = ''"
        >
          清空
        </AButton>
      </div>

      <div v-if="streamerLangs.length > 0" class="space-y-2">
        <div class="text-xs font-600 a-color-text-secondary">本歌单常用语种（按出现频次排序）</div>
        <div class="flex flex-wrap gap-1.5">
          <AButton
            v-for="l in streamerLangs"
            :key="`mine-lang-${l}`"
            size="small"
            :autoInsertSpace="false"
            :color="hasToken('lang', l) ? 'primary' : 'default'"
            :variant="hasToken('lang', l) ? 'solid' : 'outlined'"
            @click="appendToken('lang', l)"
          >
            <span>{{ l }}</span>
            <span v-if="langCounts[l]" class="ml-1 text-[11px] opacity-70 tabular-nums">{{ langCounts[l] }}</span>
          </AButton>
        </div>
      </div>

      <div class="space-y-2">
        <div class="text-xs font-600 a-color-text-secondary">全部预设语种（{{ PRESET_LANGUAGES.length }}）</div>
        <div class="flex flex-wrap gap-1.5">
          <AButton
            v-for="l in PRESET_LANGUAGES"
            :key="`preset-lang-${l}`"
            size="small"
            :autoInsertSpace="false"
            :color="hasToken('lang', l) ? 'primary' : 'default'"
            :variant="hasToken('lang', l) ? 'solid' : 'outlined'"
            @click="appendToken('lang', l)"
          >
            {{ l }}
          </AButton>
        </div>
      </div>

      <div class="pt-1 flex justify-end">
        <AButton type="primary" @click="langPickerOpen = false">完成</AButton>
      </div>
    </div>
  </AModal>

  <!-- 更多曲风分类选择弹窗（树形分组 + 搜索 + 高频优先） -->
  <AModal v-model:open="genrePickerOpen" title="选择曲风与分类标签" :width="680" :footer="null" centered>
    <div class="pt-2 space-y-3.5">
      <!-- 已选回显条 -->
      <div
        class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-h-38px"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-xs a-color-text-tertiary">已选：</span>
          <template v-if="selectedGenreTokens.length > 0">
            <ATag
              v-for="t in selectedGenreTokens"
              :key="`sel-genre-${t}`"
              color="processing"
              closable
              class="m-0!"
              @close="removeToken('genre', t)"
            >
              {{ t }}
            </ATag>
          </template>
          <span v-else class="text-xs a-color-text-tertiary">暂未选择（点击下方按钮可多选，也可在输入框自由填写）</span>
        </div>
        <AButton
          v-if="selectedGenreTokens.length > 0"
          size="small"
          type="link"
          class="px-1! text-xs!"
          @click="form.genre = ''"
        >
          清空
        </AButton>
      </div>

      <!-- 搜索与分类快速筛选 -->
      <div class="space-y-2">
        <AInput v-model:value="genreSearch" placeholder="搜索曲风标签，如 古风、ACG、高音、R&B...">
          <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
        </AInput>
        <div class="overflow-x-auto pb-0.5">
          <ASegmented
            :value="genreGroupFilter"
            :options="genreGroupOptions"
            size="small"
            @change="handleGenreGroupChange"
          />
        </div>
      </div>

      <!-- 分组标签列表 -->
      <div class="max-h-[400px] overflow-y-auto pr-1 space-y-4">
        <div v-if="genreGroupFilter === 'all' && filteredStreamerGenres.length > 0" class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-600 a-color-text-secondary">本歌单常用曲风（按出现频次排序）</span>
            <span class="text-[11px] a-color-text-tertiary tabular-nums">{{ filteredStreamerGenres.length }} 项</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <AButton
              v-for="g in filteredStreamerGenres"
              :key="`mine-genre-${g}`"
              size="small"
              :autoInsertSpace="false"
              :color="hasToken('genre', g) ? 'primary' : 'default'"
              :variant="hasToken('genre', g) ? 'solid' : 'outlined'"
              @click="appendToken('genre', g)"
            >
              <span>{{ g }}</span>
              <span v-if="genreCounts[g]" class="ml-1 text-[11px] opacity-70 tabular-nums">{{ genreCounts[g] }}</span>
            </AButton>
          </div>
        </div>

        <div v-for="group in filteredGenreGroups" :key="group.label" class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-600 a-color-text-secondary">{{ group.label }}</span>
            <span class="text-[11px] a-color-text-tertiary tabular-nums">{{ group.items.length }} 项</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <AButton
              v-for="g in group.items"
              :key="`${group.label}-${g}`"
              size="small"
              :autoInsertSpace="false"
              :color="hasToken('genre', g) ? 'primary' : 'default'"
              :variant="hasToken('genre', g) ? 'solid' : 'outlined'"
              @click="appendToken('genre', g)"
            >
              {{ g }}
            </AButton>
          </div>
        </div>

        <div
          v-if="filteredGenreGroups.length === 0 && (genreGroupFilter !== 'all' || filteredStreamerGenres.length === 0)"
          class="py-6 text-center space-y-2.5"
        >
          <div class="text-xs a-color-text-tertiary">预设分类中未找到「{{ genreSearch.trim() }}」</div>
          <AButton v-if="canQuickAddSearchGenre" size="small" type="primary" @click="addSearchedGenre">
            <template #icon><PlusOutlined /></template>
            直接添加自定义标签「{{ genreSearch.trim() }}」
          </AButton>
        </div>
      </div>

      <div class="pt-1 flex items-center justify-between gap-2 border-t a-border-border-secondary">
        <span class="text-[11px] a-color-text-tertiary">支持多选，自动使用斜杠 / 分隔写入输入框</span>
        <span class="text-[11px] a-color-text-tertiary">感谢 bot.starlwr.com 提供的分类数据</span>
        <AButton type="primary" @click="genrePickerOpen = false">完成</AButton>
      </div>
    </div>
  </AModal>
</template>
