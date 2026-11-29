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
  TeamOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from '@antdv-next/icons'
import { auth, loadStreamerDetail, logout } from '../stores/auth'
import AdminBanner from '../components/AdminBanner.vue'
import DirtyBadge from '../components/DirtyBadge.vue'
import PublishButton from '../components/PublishButton.vue'

const route = useRoute()
const router = useRouter()
const drawerOpen = ref(false)

const currentStreamerId = computed(() =>
  typeof route.params.id === 'string' ? route.params.id.toLowerCase() : '',
)

const isAdmin = computed(() => auth.account?.role === 'admin')

const currentStreamerRef = computed(() =>
  auth.streamers.find((s) => s.id === currentStreamerId.value),
)

const currentStreamerTitle = computed(() => {
  if (!currentStreamerId.value) return ''
  if (auth.current?.id === currentStreamerId.value) return auth.current.title
  return currentStreamerRef.value?.title ?? currentStreamerId.value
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

watch(
  currentStreamerId,
  async (id) => {
    if (!id) {
      auth.current = null
      return
    }
    if (auth.current?.id !== id) {
      try {
        await loadStreamerDetail(id)
      } catch {
        /* 由具体页面处理错误态 */
      }
    }
  },
  { immediate: true },
)

const selectedKeys = computed(() => {
  const name = String(route.name ?? '')
  return name ? [name] : []
})

const sideMenuItems = computed<NonNullable<MenuProps['items']>>(() => {
  const items: NonNullable<MenuProps['items']> = [
    {
      key: 'dashboard',
      icon: () => h(AppstoreOutlined),
      label: isAdmin.value ? '全部主播' : '我的主播',
    },
  ]

  if (currentStreamerId.value) {
    items.push({
      type: 'group',
      label: `当前：${currentStreamerTitle.value}`,
      children: [
        {
          key: 'streamer-songs',
          icon: () => h(UnorderedListOutlined),
          label: '歌曲列表',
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

const userDropdownMenu = computed<MenuProps>(() => ({
  items: [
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

async function handleUserMenuClick(info: { key: string | number }) {
  if (info.key === 'pwd') {
    router.push('/change-password')
  } else if (info.key === 'logout') {
    await logout()
    router.replace({ name: 'login' })
  }
}
</script>

<template>
  <a-layout class="min-h-screen bg-[#F5F7FA]">
    <!-- 桌面固定侧栏 -->
    <a-layout-sider
      :width="228"
      theme="light"
      class="hidden lg:block border-r border-gray-200 sticky top-0 h-screen overflow-y-auto"
    >
      <div class="h-14 px-5 flex items-center gap-2 border-b border-gray-100 font-600 text-base text-[#1F1F1F]">
        <AppstoreOutlined class="text-[#1677FF]" />
        <span>歌单管理后台</span>
      </div>

      <a-menu
        mode="inline"
        :selected-keys="selectedKeys"
        :items="sideMenuItems"
        class="border-r-0 mt-2"
        @click="handleSideMenuClick"
      />
    </a-layout-sider>

    <!-- 窄屏抽屉导航 -->
    <a-drawer
      v-model:open="drawerOpen"
      placement="left"
      :size="240"
      title="歌单管理后台"
      :styles="{ body: { padding: 0 } }"
    >
      <a-menu
        mode="inline"
        :selected-keys="selectedKeys"
        :items="sideMenuItems"
        class="border-r-0"
        @click="handleSideMenuClick"
      />
    </a-drawer>

    <a-layout class="min-w-0">
      <AdminBanner
        v-if="isAdmin && currentStreamerId"
        :streamer-label="`${currentStreamerTitle} (${currentStreamerId})`"
      />

      <a-layout-header
        class="sticky top-0 z-20 bg-white px-4 lg:px-6 h-14 leading-normal border-b border-gray-200 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-3 min-w-0">
          <a-button
            type="text"
            class="lg:hidden"
            aria-label="打开导航菜单"
            @click="drawerOpen = true"
          >
            <template #icon><MenuOutlined /></template>
          </a-button>

          <template v-if="currentStreamerId">
            <a-button type="link" size="small" class="px-0" @click="router.push('/')">
              <template #icon><ArrowLeftOutlined /></template>
              返回主播列表
            </a-button>
            <span class="text-gray-300">/</span>
            <span class="font-600 text-[#1F1F1F] truncate">{{ currentStreamerTitle }}</span>
            <DirtyBadge :dirty="currentDirty" :published="currentPublished" />
          </template>
          <span v-else class="font-600 text-[#1F1F1F]">
            {{ isAdmin ? '全部主播工作台' : '我的歌单工作台' }}
          </span>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <PublishButton
            v-if="currentStreamerId"
            :streamer-id="currentStreamerId"
            :dirty="currentDirty"
          />

          <a-dropdown
            placement="bottomRight"
            :menu="userDropdownMenu"
            @menu-click="handleUserMenuClick"
          >
            <a-button type="text">
              <template #icon><UserOutlined /></template>
              <span class="hidden sm:inline">UID {{ auth.account?.uid }}</span>
              <a-tag v-if="isAdmin" color="blue" class="ml-1 mr-0">管理员</a-tag>
            </a-button>
          </a-dropdown>
        </div>
      </a-layout-header>

      <a-layout-content class="p-4 lg:p-6 max-w-1400px w-full mx-auto">
        <router-view />
      </a-layout-content>
    </a-layout>
  </a-layout>
</template>
