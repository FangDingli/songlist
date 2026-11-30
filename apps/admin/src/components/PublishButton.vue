<script setup lang="ts">
import { computed, ref } from 'vue'
import { message } from 'antdv-next'
import { CloudUploadOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'

const props = withDefaults(
  defineProps<{
    streamerId: string
    dirty?: boolean
    songCount?: number
    size?: 'small' | 'middle' | 'large'
    label?: string
  }>(),
  {
    dirty: false,
    size: 'middle',
    label: '发布',
  },
)

const emit = defineEmits<{
  published: [payload: { publishedRev: number; songCount: number; publishedAt: string }]
}>()

const open = ref(false)
const publishing = ref(false)

const detailMatches = computed(() =>
  auth.current?.id === props.streamerId ? auth.current : null,
)

const effectiveDirty = computed(() => detailMatches.value?.dirty ?? props.dirty)
const effectiveSongCount = computed(() => detailMatches.value?.songCount ?? props.songCount)
const effectiveTitle = computed(
  () =>
    detailMatches.value?.title
    ?? auth.streamers.find((s) => s.id === props.streamerId)?.title
    ?? props.streamerId,
)

async function openConfirm() {
  if (!detailMatches.value) {
    try {
      await loadStreamerDetail(props.streamerId)
    } catch {
      /* 已有基础信息时仍允许确认 */
    }
  }
  open.value = true
}

async function handleConfirmPublish() {
  publishing.value = true
  try {
    const res = await unwrap(eden.api.streamers({ id: props.streamerId }).publish.post())
    syncStreamerRef(props.streamerId, { dirty: false })
    if (auth.current?.id === props.streamerId) {
      auth.current.publishedRev = res.publishedRev
      auth.current.lastPublishedAt = res.publishedAt
      auth.current.dirty = false
    }
    open.value = false
    message.success(`发布成功（${res.songCount} 首歌已同步至静态产物）`)
    emit('published', {
      publishedRev: res.publishedRev,
      songCount: res.songCount,
      publishedAt: res.publishedAt,
    })
  } catch (err) {
    if (err instanceof ApiError) {
      message.error(err.message)
    } else {
      message.error('发布失败，请稍后重试')
    }
  } finally {
    publishing.value = false
  }
}
</script>

<template>
  <a-button
    :type="effectiveDirty ? 'primary' : 'default'"
    :size="size"
    :loading="publishing"
    @click="openConfirm"
  >
    <template #icon><CloudUploadOutlined /></template>
    {{ label }}
  </a-button>

  <a-modal
    v-model:open="open"
    :title="`确认发布：${effectiveTitle}`"
    ok-text="确认发布"
    cancel-text="取消"
    :confirm-loading="publishing"
    :ok-button-props="{ disabled: effectiveSongCount === 0 }"
    @ok="handleConfirmPublish"
  >
    <div class="space-y-3 py-2 text-sm">
      <a-alert
        v-if="effectiveSongCount === 0"
        type="error"
        show-icon
        title="歌单为空，禁止发布"
        description="观众页要求至少包含 1 首有效歌曲，请先新增或导入歌曲后再发布。"
      />
      <template v-else>
        <p class="m-0">
          即将把 <strong>{{ effectiveTitle }}</strong>（<code>{{ streamerId }}</code>）的当前数据生成静态发布产物：
        </p>
        <ul class="pl-5 m-0 space-y-1 studio-text-secondary">
          <li v-if="effectiveSongCount !== undefined">有效歌曲数：<strong class="studio-text">{{ effectiveSongCount }}</strong> 首</li>
          <li>发布前会自动保存一份歌曲快照（每主播保留最近 2 条）。</li>
          <li>状态：{{ effectiveDirty ? '存在未发布改动，发布后将同步线上。' : '当前无未发布改动，可重新生成发布文件。' }}</li>
        </ul>
      </template>
    </div>
  </a-modal>
</template>
