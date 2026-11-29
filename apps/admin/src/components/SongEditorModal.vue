<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { message } from 'antdv-next'
import { ApiError, eden, unwrap } from '../api/client'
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

const props = defineProps<{
  open: boolean
  streamerId: string
  editingSong: SongItem | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: []
}>()

const saving = ref(false)
const form = reactive({
  title: '',
  singer: '',
  lang: '',
  genre: '',
  sc: '',
  paid: '',
  video: '',
  remark: '',
})

const isEdit = computed(() => props.editingSong !== null)
const okText = computed(() =>
  auth.account?.role === 'admin' ? '以管理员身份保存' : '保存',
)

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
  { immediate: true },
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
      remark: form.remark.trim() || null,
    }

    const res = props.editingSong
      ? await unwrap(
          eden.api.streamers({ id: props.streamerId }).songs({ songId: String(props.editingSong.id) }).patch(payload),
        )
      : await unwrap(eden.api.streamers({ id: props.streamerId }).songs.post(payload))

    syncStreamerRef(props.streamerId, { dirty: true })
    await loadStreamerDetail(props.streamerId).catch(() => {})

    if (res.warnings.length > 0) {
      message.warning(`已保存「${title}」，但歌单中存在同名歌曲，请注意核对是否重复`)
    } else {
      message.success(isEdit.value ? '歌曲已更新（记得点击发布同步线上）' : '歌曲已添加（记得点击发布同步线上）')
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
    @update:open="(v: boolean) => emit('update:open', v)"
    @ok="handleOk"
  >
    <a-form layout="vertical" class="pt-1">
      <a-form-item label="歌名" required>
        <a-input v-model:value="form.title" placeholder="必填，如 晴天" :maxlength="200" />
      </a-form-item>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
        <a-form-item label="歌手">
          <a-input v-model:value="form.singer" placeholder="多个歌手建议用顿号、分隔" :maxlength="500" />
        </a-form-item>
        <a-form-item label="语种">
          <a-input v-model:value="form.lang" placeholder="如 国语、日语、国语/英语" :maxlength="100" />
        </a-form-item>
      </div>

      <a-form-item label="类型（多标签可用斜杠 / 顿号 / 逗号分隔）">
        <a-input v-model:value="form.genre" placeholder="如 流行/怀旧/摇滚" :maxlength="200" />
      </a-form-item>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
        <a-form-item label="SC 金额（可选）">
          <a-input v-model:value="form.sc" placeholder="如 30，留空表示无" :maxlength="32" />
        </a-form-item>
        <a-form-item label="付费标记（可选）">
          <a-input v-model:value="form.paid" placeholder="如 30SC、舰长" :maxlength="200" />
        </a-form-item>
      </div>

      <a-form-item label="歌切 BV 号（可选）">
        <a-input v-model:value="form.video" placeholder="如 BV1xx411c7mD" :maxlength="200" />
      </a-form-item>

      <a-form-item label="备注（可选）">
        <a-textarea v-model:value="form.remark" :rows="2" placeholder="歌曲备注信息" :maxlength="1000" />
      </a-form-item>
    </a-form>
  </a-modal>
</template>
