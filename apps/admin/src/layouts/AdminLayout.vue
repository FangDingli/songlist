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
import StreamerAvatar from '../components/StreamerAvatar.vue'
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

const currentStreamerTheme = computed(() => {
  if (auth.current?.id === currentStreamerId.value && auth.current.theme) {
    return auth.current.theme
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
      label: isAdmin.value ? `主播工作区 · ${currentStreamerId.value}` : '我的歌单',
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
      :width="240"
      :theme="isDark ? 'dark' : 'light'"
      class="hidden lg:block studio-sidebar sticky top-0 h-screen overflow-y-auto"
    >
      <div class="h-14 px-4 flex items-center gap-2.5 border-b studio-border">
        <div class="w-7 h-7 rounded-[6px] bg-[#1677FF] text-white flex items-center justify-center shrink-0">
          <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.9">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="2.6" />
            <path d="M12 6.5a5.5 5.5 0 0 1 5.5 5.5" stroke-linecap="round" />
          </svg>
        </div>
        <div class="min-w-0">
          <div class="font-600 text-sm studio-text leading-tight truncate">歌单管理台</div>
          <div class="text-[11px] studio-text-muted leading-tight">Songlist Console</div>
        </div>
      </div>

      <!-- 当前主播身份卡：真实头像 + 主播专属主题色竖条 -->
      <div v-if="currentStreamerId" class="px-3 pt-3">
        <div
          class="studio-subtle rounded-[6px] p-2.5 space-y-2 border-l-3"
          :style="{ borderLeftColor: currentStreamerTheme }"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <StreamerAvatar
              :uid="auth.current?.id === currentStreamerId ? auth.current.account.uid : auth.account?.uid"
              :avatar="auth.current?.id === currentStreamerId ? auth.current.avatar : null"
              :avatar-manual="auth.current?.id === currentStreamerId ? auth.current.avatarManual : false"
              :title="currentStreamerTitle || currentStreamerId"
              :theme="currentStreamerTheme"
              :size="34"
            />
            <div class="min-w-0 flex-1">
              <div class="text-sm font-600 studio-text truncate leading-snug">
                {{ currentStreamerTitle }}
              </div>
              <div class="text-[11px] studio-text-muted truncate font-mono">
                /{{ currentStreamerId }}
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1 border-t studio-border">
            <span class="text-xs studio-text-secondary tabular-nums">
              {{ auth.current?.id === currentStreamerId ? `${auth.current.songCount} 首有效歌` : '加载中...' }}
            </span>

            <a-dropdown
              v-if="isAdmin && auth.streamers.length > 1"
              placement="bottomRight"
              :menu="switcherMenu"
              @menu-click="handleSwitchStreamer"
            >
              <a-button size="small" type="link" class="px-1 h-auto text-xs">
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
      :size="248"
      title="歌单管理台"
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
        class="sticky top-0 z-20 studio-header px-4 lg:px-6 h-14 leading-normal flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2 min-w-0">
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
              <span class="hidden sm:inline">全部主播</span>
            </a-button>
            <span class="studio-text-muted">/</span>
            <span class="font-600 studio-text truncate">{{ currentStreamerTitle }}</span>
            <span class="hidden md:inline studio-text-muted">/</span>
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
              <span class="w-6 h-6 rounded-full bg-[var(--s-brand-soft)] text-[#1677FF] inline-flex items-center justify-center text-xs">
                <UserOutlined />
              </span>
              <span class="hidden sm:inline text-sm font-500 studio-text">{{ accountDisplayName }}</span>
              <a-tag v-if="isAdmin" color="blue" class="ml-0.5 mr-0 text-[11px]">管理员</a-tag>
            </a-button>
          </a-dropdown>
        </div>
      </a-layout-header>

      <a-layout-content class="p-4 lg:p-6 max-w-1380px w-full mx-auto">
        <router-view v-if="!auth.account?.mustChangePassword" />
        <div v-else class="py-20 text-center studio-text-secondary text-sm">
          请先在弹窗中完成密码修改，完成后即可进入工作台。
        </div>
      </a-layout-content>
    </a-layout>

    <ChangePasswordModal @changed="handlePasswordChanged" />
  </a-layout>
</template>
