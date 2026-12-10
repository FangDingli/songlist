<script setup lang="ts">
import {
  AppstoreOutlined,
  AuditOutlined,
  CloudDownloadOutlined,
  CoffeeOutlined,
  CustomerServiceOutlined,
  DownOutlined,
  HistoryOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  NotificationOutlined,
  OrderedListOutlined,
  PlaySquareOutlined,
  QrcodeOutlined,
  QuestionCircleOutlined,
  SearchOutlined,
  SettingOutlined,
  SwapOutlined,
  TeamOutlined,
  UserOutlined
} from '@antdv-next/icons'
import type { MenuProps } from 'antdv-next'
import { computed, h, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AdminBanner from '../components/AdminBanner.vue'
import AnnouncementCenter from '../components/AnnouncementCenter.vue'
import ChangePasswordModal from '../components/ChangePasswordModal.vue'
import DirtyBadge from '../components/DirtyBadge.vue'
import OnboardingTour from '../components/OnboardingTour.vue'
import PublishButton from '../components/PublishButton.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'
import StreamerQrModal from '../components/StreamerQrModal.vue'
import SupportModal from '../components/SupportModal.vue'
import ThemeColorPicker from '../components/ThemeColorPicker.vue'
import ThemeToggle from '../components/ThemeToggle.vue'
import { isDark } from '../composables/useTheme'
import { auth, loadStreamerDetail, logout } from '../stores/auth'
import { toStreamerAccent } from '../utils/color'

const route = useRoute()
const router = useRouter()

const siderCollapsed = ref(false)
const drawerOpen = ref(false)
const switcherOpen = ref(false)
const switcherQuery = ref('')
const qrOpen = ref(false)
const supportOpen = ref(false)
const tourRef = ref<InstanceType<typeof OnboardingTour> | null>(null)
const tourActive = ref(false)

const isAdmin = computed(() => auth.account?.role === 'admin')

const currentStreamerId = computed(() => {
  const fromParam = typeof route.params.id === 'string' ? route.params.id.toLowerCase() : ''
  if (fromParam) return fromParam
  if (!isAdmin.value && auth.streamers.length > 0) return auth.streamers[0]!.id
  return ''
})

const currentStreamerRef = computed(() => auth.streamers.find(s => s.id === currentStreamerId.value))

const currentStreamerTitle = computed(() => {
  if (!currentStreamerId.value) return ''
  if (auth.current?.id === currentStreamerId.value) return auth.current.title || currentStreamerId.value
  return currentStreamerRef.value?.title || currentStreamerId.value
})

const currentStreamerTheme = computed(() => {
  if (auth.current?.id === currentStreamerId.value && auth.current.theme) {
    return toStreamerAccent(auth.current.theme)
  }
  return '#1677FF'
})

const currentDirty = computed(() => {
  if (!currentStreamerId.value) return false
  if (auth.current?.id === currentStreamerId.value) return auth.current.dirty
  return currentStreamerRef.value?.dirty ?? false
})

const currentPublished = computed(() => {
  if (!currentStreamerId.value) return true
  if (auth.current?.id === currentStreamerId.value) return auth.current.publishedRev > 0
  return true
})

const currentSongCount = computed(() => (auth.current?.id === currentStreamerId.value ? auth.current.songCount : null))

const currentDataRev = computed(() => (auth.current?.id === currentStreamerId.value ? auth.current.dataRev : undefined))
const currentPublishedRev = computed(() =>
  auth.current?.id === currentStreamerId.value ? auth.current.publishedRev : undefined
)

const pageTitle = computed(() => String(route.meta.title ?? '歌单管理台'))
const routeName = computed(() => String(route.name ?? ''))

const accountDisplayName = computed(() => {
  if (!auth.account) return ''
  if (auth.account.role === 'admin') return 'admin'
  return auth.streamers[0]?.id ?? auth.account.uid
})

const filteredSwitchStreamers = computed(() => {
  const q = switcherQuery.value.trim().toLowerCase()
  if (!q) return auth.streamers
  return auth.streamers.filter(s => s.id.toLowerCase().includes(q) || s.title.toLowerCase().includes(q))
})

const dirtyTotalCount = computed(() => auth.streamers.filter(s => s.dirty).length)

const selectedMenuKeys = computed(() => {
  if (routeName.value === 'dashboard') return ['dashboard']
  if (routeName.value === 'streamer-songs') return ['songs']
  if (routeName.value === 'streamer-reorder') return ['reorder']
  if (routeName.value === 'streamer-import') return ['import']
  if (routeName.value === 'streamer-settings') return ['settings']
  if (routeName.value === 'streamer-overlay') return ['overlay']
  if (routeName.value === 'streamer-backups') return ['backups']
  if (routeName.value === 'admin-accounts') return ['accounts']
  if (routeName.value === 'admin-announcements') return ['announcements']
  if (routeName.value === 'admin-audit') return ['audit']
  return []
})

/** 使用 Antdv-Next 原生分组菜单，保证键盘导航、折叠态 tooltip 与明暗主题完全一致 */
const navMenuItems = computed<NonNullable<MenuProps['items']>>(() => {
  const groups: NonNullable<MenuProps['items']> = []

  if (isAdmin.value) {
    groups.push({
      type: 'group',
      key: 'grp-workbench',
      label: siderCollapsed.value ? '' : '工作台',
      children: [
        {
          key: 'dashboard',
          icon: () => h(AppstoreOutlined),
          label: '主播总览',
          extra:
            dirtyTotalCount.value > 0
              ? h('span', { class: 'text-xs font-600 tabular-nums a-color-warning' }, String(dirtyTotalCount.value))
              : undefined
        }
      ]
    })
  }

  if (currentStreamerId.value) {
    groups.push({
      type: 'group',
      key: 'grp-streamer',
      label: siderCollapsed.value ? '' : isAdmin.value ? `主播 · ${currentStreamerId.value}` : '我的歌单',
      children: [
        {
          key: 'songs',
          icon: () => h(CustomerServiceOutlined),
          label: '歌曲管理',
          extra:
            currentSongCount.value !== null
              ? h('span', { class: 'text-xs tabular-nums a-color-text-tertiary' }, String(currentSongCount.value))
              : undefined
        },
        {
          key: 'reorder',
          icon: () => h(OrderedListOutlined),
          label: '调整顺序'
        },
        {
          key: 'import',
          icon: () => h(CloudDownloadOutlined),
          label: '导入歌单'
        },
        {
          key: 'settings',
          icon: () => h(SettingOutlined),
          label: '站点配置'
        },
        {
          key: 'overlay',
          icon: () => h(PlaySquareOutlined),
          label: '滚动歌单',
          extra: h('span', { class: 'text-[10px] font-mono font-600 a-color-primary' }, 'Beta')
        },
        {
          key: 'backups',
          icon: () => h(HistoryOutlined),
          label: '歌曲备份'
        }
      ]
    })
  }

  if (isAdmin.value) {
    groups.push({
      type: 'group',
      key: 'grp-system',
      label: siderCollapsed.value ? '' : '系统管理',
      children: [
        {
          key: 'accounts',
          icon: () => h(TeamOutlined),
          label: '账号管理'
        },
        {
          key: 'announcements',
          icon: () => h(NotificationOutlined),
          label: '系统公告'
        },
        {
          key: 'audit',
          icon: () => h(AuditOutlined),
          label: '审计日志'
        }
      ]
    })
  }

  return groups
})

const userDropdownMenu = computed<MenuProps>(() => {
  const menuItems: NonNullable<MenuProps['items']> = [
    {
      key: 'uid-info',
      label: `B 站 UID：${auth.account?.uid ?? '—'}`,
      disabled: true
    },
    { type: 'divider' },
    {
      key: 'pwd',
      icon: () => h(KeyOutlined),
      label: '修改密码'
    }
  ]

  if (!isAdmin.value) {
    menuItems.push({
      key: 'tour',
      icon: () => h(QuestionCircleOutlined),
      label: '重看新手引导'
    })
  }

  menuItems.push(
    {
      key: 'about',
      icon: () => h(InfoCircleOutlined),
      label: '关于项目'
    },
    {
      key: 'support',
      icon: () => h(CoffeeOutlined),
      label: '支持作者'
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: () => h(LogoutOutlined),
      label: '退出登录',
      danger: true
    }
  )

  return { items: menuItems }
})

async function syncCurrentStreamer() {
  const id = currentStreamerId.value
  if (!id || auth.account?.mustChangePassword) {
    if (!id) auth.current = null
    return
  }
  if (auth.current?.id !== id) {
    try {
      await loadStreamerDetail(id)
    } catch {
      /* 由具体页面展示错误态 */
    }
  }
}

watch(
  [currentStreamerId, () => auth.account?.mustChangePassword],
  () => {
    syncCurrentStreamer()
  },
  { immediate: true }
)

function go(path: string) {
  drawerOpen.value = false
  router.push(path)
}

function handleMenuClick(info: { key: string | number }) {
  const key = String(info.key)
  if (key === 'dashboard') go('/')
  else if (key === 'songs' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/songs`)
  else if (key === 'reorder' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/reorder`)
  else if (key === 'import' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/import`)
  else if (key === 'settings' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/settings`)
  else if (key === 'overlay' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/overlay`)
  else if (key === 'backups' && currentStreamerId.value) go(`/streamers/${currentStreamerId.value}/backups`)
  else if (key === 'accounts') go('/admin/accounts')
  else if (key === 'announcements') go('/admin/announcements')
  else if (key === 'audit') go('/admin/audit')
}

function switchStreamer(targetId: string) {
  const suffix =
    route.name === 'streamer-reorder'
      ? 'reorder'
      : route.name === 'streamer-import'
        ? 'import'
        : route.name === 'streamer-settings'
          ? 'settings'
          : route.name === 'streamer-overlay'
            ? 'overlay'
            : route.name === 'streamer-backups'
              ? 'backups'
              : 'songs'
  switcherOpen.value = false
  switcherQuery.value = ''
  drawerOpen.value = false
  router.push(`/streamers/${targetId}/${suffix}`)
}

function replayTour() {
  drawerOpen.value = false
  tourRef.value?.start(true)
}

async function handleUserMenuClick(info: { key: string | number }) {
  if (info.key === 'pwd') {
    auth.passwordModalOpen = true
  } else if (info.key === 'tour') {
    replayTour()
  } else if (info.key === 'about') {
    go('/about')
  } else if (info.key === 'support') {
    supportOpen.value = true
  } else if (info.key === 'logout') {
    await logout()
    router.replace({ name: 'login' })
  }
}

function handlePasswordChanged() {
  syncCurrentStreamer()
}
</script>

<template>
  <ALayout hasSider class="min-h-screen a-bg-layout">
    <!-- 桌面端可折叠侧边导航（#FAFAFA 浅轨道 / #141414 深轨道，与主画布形成清晰三层层次） -->
    <ALayoutSider
      v-model:collapsed="siderCollapsed"
      collapsible
      :trigger="null"
      :width="240"
      :collapsedWidth="64"
      :theme="isDark ? 'dark' : 'light'"
      class="hidden lg:block sticky! top-0 h-screen border-r a-border-border-secondary shrink-0"
    >
      <div class="h-full flex flex-col">
        <!-- 品牌顶栏（与右侧 Header 同高 56px，横向对齐） -->
        <div
          class="h-14 px-4 flex items-center justify-between gap-2 border-b a-border-border-secondary shrink-0"
          :class="{ 'justify-center px-2': siderCollapsed }"
        >
          <a
            href="#"
            class="flex items-center gap-2.5 min-w-0 cursor-pointer text-left no-underline"
            @click.prevent="go(isAdmin ? '/' : `/streamers/${currentStreamerId}/songs`)"
          >
            <span
              class="w-7 h-7 rounded-[6px] inline-flex items-center justify-center shrink-0"
              style="background-color: var(--studio-ink); color: var(--ant-color-bg-container)"
            >
              <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="8.5" />
                <circle cx="12" cy="12" r="2.2" fill="currentColor" />
              </svg>
            </span>
            <div v-if="!siderCollapsed" class="min-w-0">
              <div class="text-sm font-600 a-color-text leading-tight truncate">歌单管理台</div>
              <div class="text-[10px] font-mono a-color-text-tertiary leading-tight tracking-wider">SONGLIST</div>
            </div>
          </a>
        </div>

        <!-- 当前主播上下文身份卡（以 3px 主播主题色左侧细条区分身份，克制而鲜明） -->
        <div v-if="currentStreamerId" class="px-3 pt-3 pb-1 shrink-0">
          <div
            v-if="!siderCollapsed"
            class="rounded-[6px] a-bg-container border a-border-border-secondary overflow-hidden"
            :style="{ borderLeftWidth: '3px', borderLeftColor: currentStreamerTheme }"
          >
            <div class="p-2.5 flex items-center gap-2.5 min-w-0">
              <StreamerAvatar
                :uid="auth.current?.id === currentStreamerId ? auth.current.account.uid : auth.account?.uid"
                :avatar="auth.current?.id === currentStreamerId ? auth.current.avatar : null"
                :avatarManual="auth.current?.id === currentStreamerId ? auth.current.avatarManual : false"
                :title="currentStreamerTitle || currentStreamerId"
                :theme="currentStreamerTheme"
                :size="34"
              />
              <div class="min-w-0 flex-1">
                <div class="text-[13px] font-600 a-color-text truncate leading-snug">
                  {{ currentStreamerTitle }}
                </div>
                <div class="text-[11px] font-mono a-color-text-tertiary truncate">/{{ currentStreamerId }}</div>
              </div>

              <APopover
                v-if="isAdmin && auth.streamers.length > 1"
                v-model:open="switcherOpen"
                trigger="click"
                placement="rightTop"
              >
                <template #content>
                  <div class="w-60 space-y-2">
                    <AInput v-model:value="switcherQuery" size="small" placeholder="搜索主播名称或 ID...">
                      <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
                    </AInput>
                    <div class="max-h-64 overflow-y-auto space-y-0.5">
                      <div
                        v-for="s in filteredSwitchStreamers"
                        :key="s.id"
                        role="button"
                        tabindex="0"
                        class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[4px] text-left cursor-pointer transition-colors"
                        :class="
                          s.id === currentStreamerId
                            ? 'a-bg-primary-bg a-color-primary font-600'
                            : 'a-color-text hover:a-bg-fill-tertiary'
                        "
                        @click="switchStreamer(s.id)"
                        @keydown.enter.prevent="switchStreamer(s.id)"
                      >
                        <div class="min-w-0">
                          <div class="text-xs truncate">{{ s.title || s.id }}</div>
                          <div class="text-[11px] font-mono a-color-text-tertiary truncate">/{{ s.id }}</div>
                        </div>
                        <ABadge v-if="s.dirty" status="warning" />
                      </div>
                      <div
                        v-if="filteredSwitchStreamers.length === 0"
                        class="py-4 text-center text-xs a-color-text-tertiary"
                      >
                        无匹配主播
                      </div>
                    </div>
                  </div>
                </template>

                <ATooltip title="切换主播">
                  <AButton size="small" type="text" class="shrink-0">
                    <template #icon><SwapOutlined /></template>
                  </AButton>
                </ATooltip>
              </APopover>
            </div>
          </div>

          <div v-else class="flex justify-center py-1">
            <ATooltip :title="`${currentStreamerTitle} (/${currentStreamerId})`" placement="right">
              <StreamerAvatar
                :uid="auth.current?.id === currentStreamerId ? auth.current.account.uid : auth.account?.uid"
                :avatar="auth.current?.id === currentStreamerId ? auth.current.avatar : null"
                :avatarManual="auth.current?.id === currentStreamerId ? auth.current.avatarManual : false"
                :title="currentStreamerTitle || currentStreamerId"
                :theme="currentStreamerTheme"
                :size="32"
              />
            </ATooltip>
          </div>
        </div>

        <!-- 原生 Antdv-Next 内嵌导航菜单 -->
        <div class="flex-1 overflow-y-auto py-2" data-tour="sidebar-nav">
          <AMenu
            mode="inline"
            :inlineCollapsed="siderCollapsed"
            :selectedKeys="selectedMenuKeys"
            :items="navMenuItems"
            class="border-e-0! bg-transparent!"
            @click="handleMenuClick"
          />
        </div>

        <!-- 侧栏底部轻量区：支持作者与关于入口（一眼可见但不打扰歌曲维护） -->
        <div class="px-3 pb-2.5 shrink-0">
          <div v-if="!siderCollapsed" class="grid grid-cols-2 gap-1.5">
            <AButton
              size="small"
              :type="routeName === 'about' ? 'primary' : 'default'"
              :ghost="routeName === 'about'"
              class="text-xs!"
              @click="go('/about')"
            >
              <template #icon><InfoCircleOutlined /></template>
              关于
            </AButton>
            <AButton size="small" class="text-xs!" @click="supportOpen = true">
              <template #icon><CoffeeOutlined class="a-color-warning" /></template>
              请喝咖啡
            </AButton>
          </div>
          <div v-else class="flex flex-col items-center gap-1">
            <ATooltip title="关于项目" placement="right">
              <AButton
                type="text"
                size="small"
                :class="routeName === 'about' ? 'a-color-primary!' : ''"
                @click="go('/about')"
              >
                <template #icon><InfoCircleOutlined /></template>
              </AButton>
            </ATooltip>
            <ATooltip title="支持作者 · 请喝咖啡" placement="right">
              <AButton type="text" size="small" @click="supportOpen = true">
                <template #icon><CoffeeOutlined class="a-color-warning" /></template>
              </AButton>
            </ATooltip>
          </div>
        </div>

        <!-- 侧栏底部：外观模式与折叠控制 -->
        <div
          class="p-3 border-t a-border-border-secondary shrink-0 flex items-center gap-2"
          :class="siderCollapsed ? 'flex-col justify-center' : 'justify-between'"
        >
          <ThemeToggle v-if="!siderCollapsed" variant="segmented" block class="flex-1" />
          <ThemeToggle v-else variant="icon" />

          <ATooltip :title="siderCollapsed ? '展开侧栏' : '收起侧栏'" placement="right">
            <AButton type="text" size="small" class="shrink-0" @click="siderCollapsed = !siderCollapsed">
              <template #icon>
                <MenuUnfoldOutlined v-if="siderCollapsed" />
                <MenuFoldOutlined v-else />
              </template>
            </AButton>
          </ATooltip>
        </div>
      </div>
    </ALayoutSider>

    <!-- 移动端抽屉导航 -->
    <ADrawer
      v-model:open="drawerOpen"
      placement="left"
      :size="260"
      title="歌单管理台"
      :styles="{ body: { padding: '12px 0' } }"
    >
      <div class="flex flex-col h-full justify-between">
        <div class="space-y-3">
          <div v-if="currentStreamerId" class="px-3">
            <div
              class="rounded-[6px] a-bg-fill-quaternary border a-border-border-secondary p-2.5 flex items-center gap-2.5"
              :style="{ borderLeftWidth: '3px', borderLeftColor: currentStreamerTheme }"
            >
              <StreamerAvatar
                :uid="auth.current?.id === currentStreamerId ? auth.current.account.uid : auth.account?.uid"
                :avatar="auth.current?.id === currentStreamerId ? auth.current.avatar : null"
                :avatarManual="auth.current?.id === currentStreamerId ? auth.current.avatarManual : false"
                :title="currentStreamerTitle || currentStreamerId"
                :theme="currentStreamerTheme"
                :size="34"
              />
              <div class="min-w-0">
                <div class="text-sm font-600 a-color-text truncate">{{ currentStreamerTitle }}</div>
                <div class="text-xs font-mono a-color-text-tertiary truncate">/{{ currentStreamerId }}</div>
              </div>
            </div>
          </div>

          <AMenu
            mode="inline"
            :selectedKeys="selectedMenuKeys"
            :items="navMenuItems"
            class="border-e-0! bg-transparent!"
            @click="handleMenuClick"
          />
        </div>

        <div class="px-4 pt-3 border-t a-border-border-secondary space-y-2.5">
          <div class="grid grid-cols-2 gap-2">
            <AButton
              size="small"
              :type="routeName === 'about' ? 'primary' : 'default'"
              :ghost="routeName === 'about'"
              @click="go('/about')"
            >
              <template #icon><InfoCircleOutlined /></template>
              关于
            </AButton>
            <AButton
              size="small"
              @click="
                () => {
                  drawerOpen = false
                  supportOpen = true
                }
              "
            >
              <template #icon><CoffeeOutlined class="a-color-warning" /></template>
              请喝咖啡
            </AButton>
          </div>
          <ThemeToggle variant="segmented" block />
        </div>
      </div>
    </ADrawer>

    <!-- 右侧主工作区 -->
    <ALayout class="min-w-0 a-bg-layout">
      <AdminBanner
        v-if="isAdmin && currentStreamerId"
        :streamerLabel="`${currentStreamerTitle} (${currentStreamerId})`"
      />

      <ALayoutHeader
        class="sticky top-0 z-20 h-14! leading-normal! px-4! lg:px-6! flex items-center justify-between gap-3 border-b a-border-border-secondary a-bg-container"
      >
        <div class="flex items-center gap-3 min-w-0">
          <ATooltip title="打开导航菜单">
            <AButton type="text" class="lg:hidden! shrink-0" @click="drawerOpen = true">
              <template #icon><MenuOutlined /></template>
            </AButton>
          </ATooltip>

          <ABreadcrumb class="min-w-0 truncate">
            <ABreadcrumbItem v-if="isAdmin && currentStreamerId">
              <a class="cursor-pointer" @click.prevent="go('/')">全部主播</a>
            </ABreadcrumbItem>
            <ABreadcrumbItem v-if="currentStreamerId">
              <span class="inline-flex items-center gap-1.5">
                <span
                  class="w-2 h-2 rounded-full inline-block shrink-0"
                  :style="{ backgroundColor: currentStreamerTheme }"
                />
                <span class="font-600 a-color-text">{{ currentStreamerTitle }}</span>
              </span>
            </ABreadcrumbItem>
            <ABreadcrumbItem>
              <span :class="currentStreamerId ? 'a-color-text-secondary' : 'font-600 a-color-text'">
                {{ pageTitle }}
              </span>
            </ABreadcrumbItem>
          </ABreadcrumb>

          <DirtyBadge
            v-if="currentStreamerId"
            :dirty="currentDirty"
            :published="currentPublished"
            :dataRev="currentDataRev"
            :publishedRev="currentPublishedRev"
            class="shrink-0"
          />
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <ATooltip v-if="currentStreamerId && !auth.account?.mustChangePassword" title="歌单二维码">
            <AButton type="text" size="small" @click="qrOpen = true">
              <template #icon><QrcodeOutlined /></template>
            </AButton>
          </ATooltip>

          <span
            v-if="currentStreamerId && !auth.account?.mustChangePassword"
            data-tour="header-publish"
            class="inline-flex items-center"
          >
            <PublishButton :streamerId="currentStreamerId" :dirty="currentDirty" size="small" />
          </span>

          <span v-if="!auth.account?.mustChangePassword" data-tour="header-help" class="inline-flex items-center gap-1">
            <AnnouncementCenter :suppressAutoPopup="tourActive" />

            <ATooltip v-if="!isAdmin" title="新手引导">
              <AButton type="text" size="small" @click="replayTour">
                <template #icon><QuestionCircleOutlined /></template>
              </AButton>
            </ATooltip>
          </span>

          <ThemeColorPicker />

          <div class="lg:hidden">
            <ThemeToggle variant="icon" />
          </div>

          <ADivider type="vertical" class="m-0! hidden sm:inline-block" />

          <ADropdown placement="bottomRight" :menu="userDropdownMenu" @menuClick="handleUserMenuClick">
            <AButton type="text" class="px-2! h-8! inline-flex items-center gap-2">
              <UserOutlined class="a-color-text-secondary" />
              <span class="hidden sm:inline text-[13px] font-600 a-color-text max-w-120px truncate">
                {{ accountDisplayName }}
              </span>
              <ATag
                v-if="isAdmin"
                color="processing"
                class="hidden! sm:inline-flex! m-0! text-[10px]! leading-16px! px-1.5!"
              >
                ADMIN
              </ATag>
              <DownOutlined class="text-[10px] a-color-text-tertiary" />
            </AButton>
          </ADropdown>
        </div>
      </ALayoutHeader>

      <ALayoutContent class="flex-1 px-4 py-5 lg:px-6 lg:py-6">
        <div class="max-w-1360px w-full mx-auto">
          <router-view v-if="!auth.account?.mustChangePassword" v-slot="{ Component }">
            <Transition name="route-fade" mode="out-in">
              <component :is="Component" />
            </Transition>
          </router-view>

          <div v-else class="py-24 text-center a-color-text-secondary text-sm">
            请先在弹窗中完成首次密码修改，完成后即可进入歌单工作台。
          </div>
        </div>
      </ALayoutContent>
    </ALayout>

    <ChangePasswordModal @changed="handlePasswordChanged" />

    <OnboardingTour ref="tourRef" @activeChange="tourActive = $event" />

    <SupportModal v-model:open="supportOpen" />

    <StreamerQrModal
      v-if="currentStreamerId"
      v-model:open="qrOpen"
      :streamerId="currentStreamerId"
      :title="currentStreamerTitle"
      :theme="auth.current?.id === currentStreamerId ? auth.current.theme : null"
      :themeForced="auth.current?.id === currentStreamerId ? auth.current.themeForced : false"
      :uid="auth.current?.id === currentStreamerId ? auth.current.account.uid : auth.account?.uid"
      :avatar="auth.current?.id === currentStreamerId ? auth.current.avatar : null"
      :avatarManual="auth.current?.id === currentStreamerId ? auth.current.avatarManual : false"
    />
  </ALayout>
</template>
