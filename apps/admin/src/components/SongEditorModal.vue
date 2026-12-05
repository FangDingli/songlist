<script setup lang="ts">
import { computeViewerTheme, ViewerSongCard, type ViewerSong } from '@songlist/viewer-ui'
import { App } from 'antdv-next'
import { computed, reactive, ref, watch } from 'vue'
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
  singer: form.singer.trim() || '原唱歌手',
  lang: form.lang.trim(),
  genre: form.genre.trim(),
  paid: form.paid.trim() || undefined,
  video: form.video.trim() || undefined,
  remark: form.remark.trim() || undefined
}))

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
      sc: null,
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
  <AModal
    :open="open"
    :title="isEdit ? '编辑歌曲' : '新增歌曲'"
    :okText="okText"
    cancelText="取消"
    :confirmLoading="saving"
    :width="560"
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
          <span>与观众端组件完全同源</span>
        </div>

        <ViewerSongCard :song="previewSong" :no="1" :dark="isDark" :cardWidth="460" inlineRemark />
      </div>

      <AForm layout="vertical">
        <AFormItem label="歌名" required class="mb-3">
          <AInput v-model:value="form.title" placeholder="必填，如 晴天" :maxlength="200" />
        </AFormItem>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <AFormItem label="歌手" class="mb-3">
            <AInput v-model:value="form.singer" placeholder="多个歌手建议用顿号、分隔" :maxlength="500" />
          </AFormItem>
          <AFormItem label="语种" class="mb-3">
            <AInput v-model:value="form.lang" placeholder="如 国语、日语、国语/英语" :maxlength="100" />
            <div class="flex flex-wrap gap-1.5 mt-1.5">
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
            </div>
          </AFormItem>
        </div>

        <AFormItem label="曲风标签（多标签可用斜杠 / 顿号 / 逗号分隔）" class="mb-3">
          <AInput v-model:value="form.genre" placeholder="如 流行/怀旧/摇滚" :maxlength="200" />
          <div v-if="quickGenres.length > 0" class="flex flex-wrap items-center gap-1.5 mt-1.5">
            <span class="text-xs a-color-text-tertiary mr-0.5">常用：</span>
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
          </div>
        </AFormItem>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <AFormItem label="付费标记（可选，可填 SC、礼物、舰队等级等）" class="mb-3">
            <AInput v-model:value="form.paid" placeholder="如 30SC、舰长、提督、玫瑰，留空免费" :maxlength="200" />
          </AFormItem>
          <AFormItem label="歌切 BV 号（可选）" class="mb-3">
            <AInput v-model:value="form.video" placeholder="如 BV1xx411c7mD" :maxlength="200" />
          </AFormItem>
        </div>

        <AFormItem label="备注（可选）" class="mb-0">
          <ATextarea
            :value="form.remark"
            :rows="2"
            placeholder="演唱说明、升降调备注等"
            :maxlength="1000"
            @update:value="(v: unknown) => (form.remark = String(v ?? ''))"
          />
        </AFormItem>
      </AForm>
    </div>
  </AModal>
</template>
