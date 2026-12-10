<script setup lang="ts">
import { BellOutlined, CheckOutlined, NotificationOutlined } from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import { auth } from '../stores/auth'
import { formatDateTime } from '../utils/format'
import EmptyState from './EmptyState.vue'
import RelativeTime from './RelativeTime.vue'

type AnnouncementLevel = 'info' | 'warning' | 'success'

interface PublishedAnnouncementItem {
  id: number
  title: string
  content: string
  level: AnnouncementLevel
  pinned: boolean
  publishedAt: string
  updatedAt: string
  isRead: boolean
}

const props = withDefaults(
  defineProps<{
    /** 新手引导进行中时暂缓自动弹出未读公告弹窗，避免两个遮罩叠在一起 */
    suppressAutoPopup?: boolean
  }>(),
  {
    suppressAutoPopup: false
  }
)

const LEVEL_META: Record<AnnouncementLevel, { label: string; color: string; borderColor: string }> = {
  info: { label: '常规通知', color: 'processing', borderColor: '#1677FF' },
  warning: { label: '重要提醒', color: 'warning', borderColor: '#FAAD14' },
  success: { label: '更新上线', color: 'success', borderColor: '#52C41A' }
}

const { message } = App.useApp()

const loading = ref(false)
const items = ref<PublishedAnnouncementItem[]>([])
const unreadCount = ref(0)
const drawerOpen = ref(false)
const popupOpen = ref(false)
const autoPopupShown = ref(false)
const markingAll = ref(false)

const unreadItems = computed(() => items.value.filter(i => !i.isRead))

async function fetchAnnouncements() {
  if (!auth.account || auth.account.mustChangePassword) return
  loading.value = true
  try {
    const res = await unwrap(eden.api.announcements.get())
    items.value = res.items
    unreadCount.value = res.unreadCount
    maybeOpenAutoPopup()
  } catch {
    /* 公告拉取失败不影响主工作流 */
  } finally {
    loading.value = false
  }
}

function maybeOpenAutoPopup() {
  if (autoPopupShown.value || props.suppressAutoPopup) return
  if (!auth.account || auth.account.mustChangePassword) return
  if (unreadItems.value.length > 0) {
    autoPopupShown.value = true
    popupOpen.value = true
  }
}

async function openDrawer() {
  drawerOpen.value = true
  await fetchAnnouncements()
}

async function markRead(item: PublishedAnnouncementItem) {
  if (item.isRead) return
  try {
    await unwrap(eden.api.announcements({ id: String(item.id) }).read.post())
    item.isRead = true
    unreadCount.value = Math.max(0, unreadCount.value - 1)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '标记已读失败')
  }
}

async function handleMarkAllRead(closePopup = false) {
  if (unreadCount.value === 0) {
    if (closePopup) popupOpen.value = false
    return
  }
  markingAll.value = true
  try {
    await unwrap(eden.api.announcements['read-all'].post())
    for (const item of items.value) {
      item.isRead = true
    }
    unreadCount.value = 0
    if (closePopup) {
      popupOpen.value = false
    } else {
      message.success('已全部标为已读')
    }
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '操作失败')
  } finally {
    markingAll.value = false
  }
}

watch(
  [() => auth.account?.id, () => auth.account?.mustChangePassword],
  ([accId, mustChange]) => {
    if (!accId) {
      items.value = []
      unreadCount.value = 0
      autoPopupShown.value = false
      popupOpen.value = false
      drawerOpen.value = false
      return
    }
    if (!mustChange) {
      fetchAnnouncements()
    }
  },
  { immediate: true }
)

watch(
  () => props.suppressAutoPopup,
  suppressed => {
    if (!suppressed) {
      maybeOpenAutoPopup()
    }
  }
)
</script>

<template>
  <!-- 顶栏公告铃铛入口 -->
  <ATooltip :title="unreadCount > 0 ? `有 ${unreadCount} 条未读公告` : '系统公告'">
    <ABadge :count="unreadCount" :overflowCount="9" size="small" :offset="[-4, 4]">
      <AButton type="text" size="small" @click="openDrawer">
        <template #icon><BellOutlined /></template>
      </AButton>
    </ABadge>
  </ATooltip>

  <!-- 首次进入系统时的未读公告弹窗 -->
  <AModal v-model:open="popupOpen" :width="560" :footer="null" :maskClosable="false">
    <template #title>
      <div class="flex items-center gap-2">
        <NotificationOutlined class="a-color-primary" />
        <span>系统公告</span>
        <ATag v-if="unreadItems.length > 0" color="processing" class="m-0! text-[11px]!">
          {{ unreadItems.length }} 条未读
        </ATag>
      </div>
    </template>

    <div class="pt-2 space-y-3">
      <div class="max-h-420px overflow-y-auto space-y-3 pr-1">
        <article
          v-for="item in unreadItems"
          :key="item.id"
          class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-4"
          :style="{ borderLeftWidth: '3px', borderLeftColor: LEVEL_META[item.level].borderColor }"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap min-w-0">
              <ATag v-if="item.pinned" color="volcano" class="m-0! text-[11px]!">置顶</ATag>
              <ATag :color="LEVEL_META[item.level].color" class="m-0! text-[11px]!">
                {{ LEVEL_META[item.level].label }}
              </ATag>
              <h3 class="text-sm font-600 a-color-text m-0">{{ item.title }}</h3>
            </div>
            <span class="text-[11px] a-color-text-tertiary shrink-0 whitespace-nowrap">
              <RelativeTime :datetime="item.publishedAt" fallback="" />
            </span>
          </div>

          <div class="text-[13px] leading-relaxed a-color-text-secondary whitespace-pre-wrap break-words mt-2.5">
            {{ item.content }}
          </div>
        </article>
      </div>

      <div class="flex items-center justify-between gap-2 pt-2 border-t a-border-border-secondary">
        <AButton
          size="small"
          type="link"
          class="px-0!"
          @click="
            () => {
              popupOpen = false
              drawerOpen = true
            }
          "
        >
          查看全部历史公告
        </AButton>
        <ASpace :size="8">
          <AButton @click="popupOpen = false">稍后再看</AButton>
          <AButton type="primary" :loading="markingAll" @click="handleMarkAllRead(true)">
            <template #icon><CheckOutlined /></template>
            我知道了
          </AButton>
        </ASpace>
      </div>
    </div>
  </AModal>

  <!-- 全部公告抽屉 -->
  <ADrawer v-model:open="drawerOpen" title="系统公告" placement="right" :size="440">
    <template #extra>
      <AButton v-if="unreadCount > 0" size="small" type="link" :loading="markingAll" @click="handleMarkAllRead(false)">
        全部标为已读
      </AButton>
    </template>

    <ASpin :spinning="loading">
      <EmptyState
        v-if="!loading && items.length === 0"
        title="暂无系统公告"
        description="管理员发布的新通知或功能更新都会展示在这里。"
      />

      <div v-else class="space-y-3">
        <article
          v-for="item in items"
          :key="item.id"
          class="rounded-[6px] border a-border-border-secondary p-3.5 transition-colors"
          :class="item.isRead ? 'a-bg-container' : 'a-bg-fill-quaternary'"
          :style="{ borderLeftWidth: '3px', borderLeftColor: LEVEL_META[item.level].borderColor }"
          @click="markRead(item)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap min-w-0">
              <ABadge v-if="!item.isRead" status="processing" />
              <ATag v-if="item.pinned" color="volcano" class="m-0! text-[11px]!">置顶</ATag>
              <ATag :color="LEVEL_META[item.level].color" class="m-0! text-[11px]!">
                {{ LEVEL_META[item.level].label }}
              </ATag>
              <h4 class="text-sm font-600 a-color-text m-0">{{ item.title }}</h4>
            </div>
          </div>

          <div class="text-[13px] leading-relaxed a-color-text-secondary whitespace-pre-wrap break-words mt-2">
            {{ item.content }}
          </div>

          <div
            class="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t a-border-border-secondary text-[11px]"
          >
            <ATooltip :title="formatDateTime(item.publishedAt)">
              <span class="a-color-text-tertiary">
                发布于
                <RelativeTime :datetime="item.publishedAt" fallback="" />
              </span>
            </ATooltip>
            <span v-if="item.isRead" class="a-color-text-tertiary">已读</span>
            <AButton v-else size="small" type="link" class="p-0! h-auto! text-xs!" @click.stop="markRead(item)">
              标为已读
            </AButton>
          </div>
        </article>
      </div>
    </ASpin>
  </ADrawer>
</template>
