<script setup lang="ts">
import { PlayCircleOutlined } from '@antdv-next/icons'
import { songTags } from '@songlist/shared'
import { App } from 'antdv-next'
import { computed, reactive, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { presetTagColor } from '../utils/color'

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

const DEFAULT_LANGS = ['国语', '日语', '英语', '粤语', '韩语']

const props = withDefaults(
  defineProps<{
    open: boolean
    streamerId: string
    editingSong: SongItem | null
    suggestedLangs?: string[]
    suggestedGenres?: string[]
  }>(),
  {
    suggestedLangs: () => [],
    suggestedGenres: () => []
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: []
}>()

const { message } = App.useApp()
const saving = ref(false)
const form = reactive({
  title: '',
  singer: '',
  lang: '',
  genre: '',
  sc: '',
  paid: '',
  video: '',
  remark: ''
})

const isEdit = computed(() => props.editingSong !== null)
const okText = computed(() => (auth.account?.role === 'admin' ? '以管理员身份保存' : '保存'))

const quickLangs = computed(() => {
  const merged = [...props.suggestedLangs, ...DEFAULT_LANGS]
  return [...new Set(merged)].slice(0, 6)
})

const quickGenres = computed(() => props.suggestedGenres.slice(0, 12))

const previewTags = computed(() => songTags({ genre: form.genre }))
const previewPaidLabel = computed(() => {
  if (form.paid.trim()) return form.paid.trim()
  if (form.sc.trim() && form.sc.trim() !== '0') return `${form.sc.trim()} SC`
  return ''
})

function appendToken(field: 'lang' | 'genre', token: string) {
  const cur = form[field]
    .split(/[;；,，、/]/)
    .map(s => s.trim())
    .filter(Boolean)
  if (cur.includes(token)) {
    form[field] = cur.filter(x => x !== token).join('/')
  } else {
    form[field] = [...cur, token].join('/')
  }
}

function hasToken(field: 'lang' | 'genre', token: string): boolean {
  return form[field]
    .split(/[;；,，、/+＋]/)
    .map(s => s.trim())
    .includes(token)
}

watch(
  () => [props.open, props.editingSong] as const,
  ([isOpen, song]) => {
    if (!isOpen) return
    if (song) {
      form.title = song.title
      form.singer = song.singer
      form.lang = song.lang
      form.genre = song.genre
      form.sc = song.sc ?? ''
      form.paid = song.paid ?? ''
      form.video = song.video ?? ''
      form.remark = song.remark ?? ''
    } else {
      form.title = ''
      form.singer = ''
      form.lang = ''
      form.genre = ''
      form.sc = ''
      form.paid = ''
      form.video = ''
      form.remark = ''
    }
  },
  { immediate: true }
)

async function handleOk() {
  const title = form.title.trim()
  if (!title) {
    message.warning('请输入歌名')
    return
  }

  saving.value = true
  try {
    const payload = {
      title,
      singer: form.singer.trim(),
      lang: form.lang.trim(),
      genre: form.genre.trim(),
      sc: form.sc.trim() || null,
      paid: form.paid.trim() || null,
      video: form.video.trim() || null,
      remark: form.remark.trim() || null
    }

    const res = props.editingSong
      ? await unwrap(
          eden.api
            .streamers({ id: props.streamerId })
            .songs({ songId: String(props.editingSong.id) })
            .patch(payload)
        )
      : await unwrap(eden.api.streamers({ id: props.streamerId }).songs.post(payload))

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
  <a-modal
    :open="open"
    :title="isEdit ? '编辑歌曲' : '新增歌曲'"
    :ok-text="okText"
    cancel-text="取消"
    :confirm-loading="saving"
    :width="560"
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleOk"
  >
    <div class="pt-2 space-y-4">
      <!-- 实时观众端歌卡预览（贴近真实观众站 SongCard 结构） -->
      <div class="rounded-[6px] border a-border-border-secondary p-3" style="background-color: var(--studio-paper)">
        <div class="flex items-center justify-between text-[11px] a-color-text-tertiary mb-2">
          <span class="font-600">观众端歌卡实时预览</span>
          <span>点击即可复制点歌口令</span>
        </div>

        <div
          class="relative overflow-hidden rounded-[8px] a-bg-container border px-4 py-3"
          :class="previewPaidLabel ? 'a-border-error-border' : 'a-border-border-secondary'"
        >
          <span
            class="pointer-events-none select-none absolute right-3 bottom-1 text-32px leading-none font-600 tabular-nums opacity-[0.06] a-color-text"
          >
            01
          </span>

          <div class="relative z-10 flex items-center justify-between gap-2">
            <span class="font-600 text-sm a-color-text truncate">
              {{ form.title.trim() || '在这里输入歌名...' }}
            </span>
            <div class="flex items-center gap-1.5 shrink-0">
              <span v-if="form.lang.trim()" class="text-xs font-600 a-color-primary">
                {{ form.lang.trim() }}
              </span>
              <span v-if="previewPaidLabel" class="paid-chip">
                {{ previewPaidLabel }}
              </span>
              <span v-if="form.video.trim()" class="bili-chip">
                <PlayCircleOutlined />
                <span>歌切</span>
              </span>
            </div>
          </div>

          <div class="relative z-10 mt-1.5 flex items-center justify-between gap-2">
            <span class="text-xs a-color-text-secondary truncate">
              {{ form.singer.trim() || '原唱歌手' }}
            </span>
            <div v-if="previewTags.length > 0" class="flex items-center gap-1 flex-wrap justify-end">
              <a-tag v-for="t in previewTags.slice(0, 4)" :key="t" :color="presetTagColor(t)" class="m-0! text-[11px]!">
                {{ t }}
              </a-tag>
            </div>
          </div>

          <div
            v-if="form.remark.trim()"
            class="relative z-10 mt-2 pt-1.5 border-t a-border-border-secondary text-[11px] a-color-text-tertiary truncate"
          >
            备注：{{ form.remark.trim() }}
          </div>
        </div>
      </div>

      <a-form layout="vertical">
        <a-form-item label="歌名" required class="mb-3">
          <a-input v-model:value="form.title" placeholder="必填，如 晴天" :maxlength="200" />
        </a-form-item>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <a-form-item label="歌手" class="mb-3">
            <a-input v-model:value="form.singer" placeholder="多个歌手建议用顿号、分隔" :maxlength="500" />
          </a-form-item>
          <a-form-item label="语种" class="mb-3">
            <a-input v-model:value="form.lang" placeholder="如 国语、日语、国语/英语" :maxlength="100" />
            <div class="flex flex-wrap gap-1 mt-1.5">
              <button
                v-for="l in quickLangs"
                :key="l"
                type="button"
                class="filter-chip h-22px! px-2! text-[11px]!"
                :class="{ 'filter-chip-active': hasToken('lang', l) }"
                @click="appendToken('lang', l)"
              >
                {{ l }}
              </button>
            </div>
          </a-form-item>
        </div>

        <a-form-item label="曲风标签（多标签可用斜杠 / 顿号 / 逗号分隔）" class="mb-3">
          <a-input v-model:value="form.genre" placeholder="如 流行/怀旧/摇滚" :maxlength="200" />
          <div v-if="quickGenres.length > 0" class="flex flex-wrap items-center gap-1 mt-1.5">
            <span class="text-[11px] a-color-text-tertiary mr-0.5">常用：</span>
            <button
              v-for="g in quickGenres"
              :key="g"
              type="button"
              class="filter-chip h-22px! px-2! text-[11px]!"
              :class="{ 'filter-chip-active': hasToken('genre', g) }"
              @click="appendToken('genre', g)"
            >
              {{ g }}
            </button>
          </div>
        </a-form-item>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <a-form-item label="SC 金额（可选）" class="mb-3">
            <a-input v-model:value="form.sc" placeholder="如 30，留空表示免费" :maxlength="32" />
          </a-form-item>
          <a-form-item label="付费标记（可选）" class="mb-3">
            <a-input v-model:value="form.paid" placeholder="如 30SC、舰长、提督" :maxlength="200" />
          </a-form-item>
        </div>

        <a-form-item label="歌切 BV 号（可选）" class="mb-3">
          <a-input v-model:value="form.video" placeholder="如 BV1xx411c7mD" :maxlength="200" />
        </a-form-item>

        <a-form-item label="备注（可选）" class="mb-0">
          <a-textarea v-model:value="form.remark" :rows="2" placeholder="演唱说明、升降调备注等" :maxlength="1000" />
        </a-form-item>
      </a-form>
    </div>
  </a-modal>
</template>
