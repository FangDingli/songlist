<script setup lang="ts">
import { computed, h, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { MenuProps } from 'antdv-next'
import {
  AppstoreOutlined,
  ArrowLeftOutlined,
  AuditOutlined,
  HistoryOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuOutlined,
  SettingOutlined,
  SoundOutlined,
  SwapOutlined,
  TeamOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from '@antdv-next/icons'
import { auth, loadStreamerDetail, logout } from '../stores/auth'
import { isDark } from '../composables/useTheme'
import AdminBanner from '../components/AdminBanner.vue'
import ChangePasswordModal from '../components/ChangePasswordModal.vue'
import DirtyBadge from '../components/DirtyBadge.vue'
import PublishButton from '../components/PublishButton.vue'
import ThemeToggle from '../components/ThemeToggle.vue'

const route = useRoute()
const router = useRouter()
const drawerOpen = ref(false)

const isAdmin = computed(() => auth.account?.role === 'admin')

const currentStreamerId = computed(() => {
  const fromParam = typeof route.params.id === 'string' ? route.params.id.toLowerCase() : ''
  if (fromParam) return fromParam
  if (!isAdmin.value && auth.streamers.length > 0) return auth.streamers[0]!.id
  return ''
})

const currentStreamerRef = computed(() =>
  auth.streamers.find((s) => s.id === currentStreamerId.value),
)

const currentStreamerTitle = computed(() => {
  if (!currentStreamerId.value) return ''
  if (auth.current?.id === currentStreamerId.value) return auth.current.title || currentStreamerId.value
  return currentStreamerRef.value?.title || currentStreamerId.value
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

const pageTitle = computed(() => String(route.meta.title ?? '歌单管理台'))

const accountDisplayName = computed(() => {
  if (!auth.account) return ''
  if (auth.account.role === 'admin') return 'admin'
  return auth.streamers[0]?.id ?? auth.account.uid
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
      /* 由具体页面处理错误态 */
    }
  }
}

watch(
  [currentStreamerId, () => auth.account?.mustChangePassword],
  () => {
    syncCurrentStreamer()
  },
  { immediate: true },
)

const selectedKeys = computed(() => {
  const name = String(route.name ?? '')
  return name ? [name] : []
})

const sideMenuItems = computed<NonNullable<MenuProps['items']>>(() => {
  const items: NonNullable<MenuProps['items']> = []

  // 仅管理员拥有「主播总览」；普通主播直接操作自己的歌单工作区
  if (isAdmin.value) {
    items.push({
      key: 'dashboard',
      icon: () => h(AppstoreOutlined),
      label: '主播总览',
    })
  }

  if (currentStreamerId.value) {
    items.push({
      type: 'group',
      label: isAdmin.value ? `当前主播 · ${currentStreamerId.value}` : '我的歌单',
      children: [
        {
          key: 'streamer-songs',
          icon: () => h(UnorderedListOutlined),
          label: '歌曲管理',
        },
        {
          key: 'streamer-settings',
          icon: () => h(SettingOutlined),
          label: '站点配置',
        },
        {
          key: 'streamer-backups',
          icon: () => h(HistoryOutlined),
          label: '歌曲备份',
        },
      ],
    })
  }

  if (isAdmin.value) {
    items.push({
      type: 'group',
      label: '系统管理',
      children: [
        {
          key: 'admin-accounts',
          icon: () => h(TeamOutlined),
          label: '账号管理',
        },
        {
          key: 'admin-audit',
          icon: () => h(AuditOutlined),
          label: '审计日志',
        },
      ],
    })
  }

  return items
})

const switcherMenu = computed<MenuProps>(() => ({
  selectedKeys: currentStreamerId.value ? [currentStreamerId.value] : [],
  items: auth.streamers.map((s) => ({
    key: s.id,
    label: `${s.title || s.id} (${s.id})`,
  })),
}))

const userDropdownMenu = computed<MenuProps>(() => ({
  items: [
    {
      key: 'uid-info',
      label: `B 站 UID：${auth.account?.uid ?? '—'}`,
      disabled: true,
    },
    { type: 'divider' },
    {
      key: 'pwd',
      icon: () => h(KeyOutlined),
      label: '修改密码',
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: () => h(LogoutOutlined),
      label: '退出登录',
      danger: true,
    },
  ],
}))

function handleSideMenuClick(info: { key: string | number }) {
  const key = String(info.key)
  drawerOpen.value = false
  if (key === 'dashboard') router.push('/')
  else if (key === 'streamer-songs' && currentStreamerId.value) {
    router.push(`/streamers/${currentStreamerId.value}/songs`)
  } else if (key === 'streamer-settings' && currentStreamerId.value) {
    router.push(`/streamers/${currentStreamerId.value}/settings`)
  } else if (key === 'streamer-backups' && currentStreamerId.value) {
    router.push(`/streamers/${currentStreamerId.value}/backups`)
  } else if (key === 'admin-accounts') router.push('/admin/accounts')
  else if (key === 'admin-audit') router.push('/admin/audit')
}

function handleSwitchStreamer(info: { key: string | number }) {
  const targetId = String(info.key)
  const suffix =
    route.name === 'streamer-settings'
      ? 'settings'
      : route.name === 'streamer-backups'
        ? 'backups'
        : 'songs'
  drawerOpen.value = false
  router.push(`/streamers/${targetId}/${suffix}`)
}

async function handleUserMenuClick(info: { key: string | number }) {
  if (info.key === 'pwd') {
    auth.passwordModalOpen = true
  } else if (info.key === 'logout') {
    await logout()
    router.replace({ name: 'login' })
  }
}

function handlePasswordChanged() {
  // mustChangePassword 变为 false 后 <router-view> 会自动挂载，此处只需同步当前主播详情
  syncCurrentStreamer()
}
</script>

<template>
  <a-layout class="min-h-screen studio-shell">
    <!-- 桌面固定侧栏 -->
    <a-layout-sider
      :width="244"
      :theme="isDark ? 'dark' : 'light'"
      class="hidden lg:block studio-sidebar sticky top-0 h-screen overflow-y-auto"
    >
      <div class="h-15 px-4 flex items-center gap-2.5 border-b studio-border">
        <div class="w-8 h-8 rounded-lg brand-gradient-badge text-white flex items-center justify-center shrink-0">
          <SoundOutlined class="text-base" />
        </div>
        <div class="min-w-0">
          <div class="font-600 text-sm studio-text leading-tight truncate">Songlist Studio</div>
          <div class="text-[11px] studio-text-muted leading-tight">点歌单管理台</div>
        </div>
      </div>

      <!-- 当前主播上下文卡片 -->
      <div v-if="currentStreamerId" class="px-3 pt-3">
        <div class="studio-subtle rounded-xl p-3 space-y-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div
              class="w-9 h-9 rounded-lg flex items-center justify-center text-sm font-600 text-white shrink-0"
              :style="{ backgroundColor: auth.current?.theme || '#2563EB' }"
            >
              {{ (currentStreamerTitle || currentStreamerId).slice(0, 1).toUpperCase() }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-sm font-600 studio-text truncate">{{ currentStreamerTitle }}</div>
              <div class="text-xs studio-text-muted truncate">@{{ currentStreamerId }}</div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1">
            <span class="text-xs studio-text-secondary">
              {{ auth.current?.id === currentStreamerId ? `${auth.current.songCount} 首有效歌` : '管理中' }}
            </span>

            <a-dropdown
              v-if="isAdmin && auth.streamers.length > 1"
              placement="bottomRight"
              :menu="switcherMenu"
              @menu-click="handleSwitchStreamer"
            >
              <a-button size="small" type="text" class="px-1.5 text-xs">
                <template #icon><SwapOutlined /></template>
                切换
              </a-button>
            </a-dropdown>
          </div>
        </div>
      </div>

      <a-menu
        mode="inline"
        :theme="isDark ? 'dark' : 'light'"
        :selected-keys="selectedKeys"
        :items="sideMenuItems"
        class="border-r-0 mt-2 bg-transparent!"
        @click="handleSideMenuClick"
      />
    </a-layout-sider>

    <!-- 窄屏抽屉导航 -->
    <a-drawer
      v-model:open="drawerOpen"
      placement="left"
      :size="252"
      title="Songlist Studio"
      :styles="{ body: { padding: '8px 0' } }"
    >
      <a-menu
        mode="inline"
        :theme="isDark ? 'dark' : 'light'"
        :selected-keys="selectedKeys"
        :items="sideMenuItems"
        class="border-r-0 bg-transparent!"
        @click="handleSideMenuClick"
      />
    </a-drawer>

    <a-layout class="min-w-0 bg-transparent!">
      <AdminBanner
        v-if="isAdmin && currentStreamerId"
        :streamer-label="`${currentStreamerTitle} (${currentStreamerId})`"
      />

      <a-layout-header
        class="sticky top-0 z-20 studio-header px-4 lg:px-6 h-15 leading-normal flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <a-button
            type="text"
            class="lg:hidden"
            aria-label="打开导航菜单"
            @click="drawerOpen = true"
          >
            <template #icon><MenuOutlined /></template>
          </a-button>

          <template v-if="isAdmin && currentStreamerId">
            <a-button type="text" size="small" class="px-1.5 studio-text-secondary" @click="router.push('/')">
              <template #icon><ArrowLeftOutlined /></template>
              <span class="hidden sm:inline">主播总览</span>
            </a-button>
            <span class="studio-text-muted">/</span>
            <span class="font-600 studio-text truncate">{{ currentStreamerTitle }}</span>
            <span class="hidden md:inline studio-text-muted">·</span>
            <span class="hidden md:inline text-sm studio-text-secondary">{{ pageTitle }}</span>
            <DirtyBadge :dirty="currentDirty" :published="currentPublished" />
          </template>

          <template v-else-if="!isAdmin && currentStreamerId">
            <span class="font-600 studio-text truncate">{{ pageTitle }}</span>
            <DirtyBadge :dirty="currentDirty" :published="currentPublished" />
          </template>

          <span v-else class="font-600 studio-text">{{ pageTitle }}</span>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <PublishButton
            v-if="currentStreamerId && !auth.account?.mustChangePassword"
            :streamer-id="currentStreamerId"
            :dirty="currentDirty"
          />

          <ThemeToggle />

          <a-dropdown
            placement="bottomRight"
            :menu="userDropdownMenu"
            @menu-click="handleUserMenuClick"
          >
            <a-button type="text" class="flex items-center gap-1.5 px-2">
              <span class="w-6 h-6 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-300 inline-flex items-center justify-center text-xs">
                <UserOutlined />
              </span>
              <span class="hidden sm:inline text-sm font-500 studio-text">{{ accountDisplayName }}</span>
              <a-tag v-if="isAdmin" color="blue" class="ml-0.5 mr-0 text-[11px]">管理员</a-tag>
            </a-button>
          </a-dropdown>
        </div>
      </a-layout-header>

      <a-layout-content class="p-4 lg:p-6 max-w-1400px w-full mx-auto">
        <router-view v-if="!auth.account?.mustChangePassword" />
        <div v-else class="py-20 text-center studio-text-secondary text-sm">
          请先在弹窗中完成密码修改，完成后即可进入工作台。
        </div>
      </a-layout-content>
    </a-layout>

    <ChangePasswordModal @changed="handlePasswordChanged" />
  </a-layout>
</template>
