<script setup lang="ts">
import { CloudUploadOutlined } from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, ref } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, loadStreamerDetail, syncStreamerRef } from '../stores/auth'
import { formatNumber } from '../utils/format'
import RelativeTime from './RelativeTime.vue'
import StreamerAvatar from './StreamerAvatar.vue'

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
    label: ''
  }
)

const emit = defineEmits<{
  published: [payload: { publishedRev: number; songCount: number; publishedAt: string }]
}>()

const { message } = App.useApp()
const open = ref(false)
const publishing = ref(false)

const detailMatches = computed(() => (auth.current?.id === props.streamerId ? auth.current : null))

const effectiveDirty = computed(() => detailMatches.value?.dirty ?? props.dirty)
const effectiveSongCount = computed(() => detailMatches.value?.songCount ?? props.songCount)
const effectiveTitle = computed(
  () => detailMatches.value?.title ?? auth.streamers.find(s => s.id === props.streamerId)?.title ?? props.streamerId
)

const buttonText = computed(() => {
  if (props.label) return props.label
  return effectiveDirty.value ? '发布更新' : '发布'
})

async function openConfirm() {
  if (!detailMatches.value) {
    try {
      await loadStreamerDetail(props.streamerId)
    } catch {
      /* 已有基础信息时仍允许打开确认弹窗 */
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
    message.success(`发布成功，${res.songCount} 首歌曲已生成至静态目录`)
    emit('published', {
      publishedRev: res.publishedRev,
      songCount: res.songCount,
      publishedAt: res.publishedAt
    })
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '发布失败，请稍后重试')
  } finally {
    publishing.value = false
  }
}
</script>

<template>
  <a-button :type="effectiveDirty ? 'primary' : 'default'" :size="size" :loading="publishing" @click.stop="openConfirm">
    <template #icon><CloudUploadOutlined /></template>
    {{ buttonText }}
  </a-button>

  <a-modal
    v-model:open="open"
    title="确认发布静态歌单"
    ok-text="立即发布"
    cancel-text="取消"
    :confirm-loading="publishing"
    :ok-button-props="{ disabled: effectiveSongCount === 0 }"
    :width="480"
    @ok="handleConfirmPublish"
  >
    <div class="pt-2 space-y-4">
      <div class="flex items-center gap-3">
        <StreamerAvatar
          :uid="detailMatches?.account.uid"
          :avatar="detailMatches?.avatar"
          :avatar-manual="detailMatches?.avatarManual"
          :title="effectiveTitle"
          :theme="detailMatches?.theme"
          :size="40"
        />
        <div class="min-w-0 flex-1">
          <div class="text-sm font-600 a-color-text truncate">{{ effectiveTitle }}</div>
          <div class="text-xs a-color-text-tertiary font-mono mt-0.5">/{{ streamerId }}</div>
        </div>
      </div>

      <a-alert
        v-if="effectiveSongCount === 0"
        type="error"
        show-icon
        title="歌单为空，禁止发布"
        description="观众页要求至少包含 1 首有效歌曲，请先新增或导入歌曲后再发布。"
      />

      <template v-else>
        <a-descriptions bordered size="small" :column="2">
          <a-descriptions-item label="有效曲目">
            <span class="font-600 tabular-nums">
              {{ effectiveSongCount !== undefined ? `${formatNumber(effectiveSongCount)} 首` : '—' }}
            </span>
          </a-descriptions-item>
          <a-descriptions-item label="变更状态">
            <a-badge
              :status="effectiveDirty ? 'warning' : 'success'"
              :text="effectiveDirty ? '有未发布改动' : '与线上一致'"
            />
          </a-descriptions-item>
          <a-descriptions-item v-if="detailMatches" label="版本进度">
            <span class="font-mono text-xs tabular-nums">
              rev {{ detailMatches.publishedRev }} → rev {{ detailMatches.dataRev }}
            </span>
          </a-descriptions-item>
          <a-descriptions-item v-if="detailMatches" label="上次发布">
            <RelativeTime :datetime="detailMatches.lastPublishedAt" fallback="从未发布" />
          </a-descriptions-item>
        </a-descriptions>

        <a-alert
          type="info"
          show-icon
          title="发布前会自动留存一份歌曲快照（每主播保留最近 2 份），随后原子更新静态 JSON 与首页入驻清单。"
        />
      </template>
    </div>
  </a-modal>
</template>
