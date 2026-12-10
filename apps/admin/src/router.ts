import { createRouter, createWebHistory } from 'vue-router'
import { registerAuthFailureHandler } from './api/client'
import { auth, canAccessStreamer, getDefaultHomePath, loadMe, logoutLocal } from './stores/auth'

/** 校验跳转目标仅限站内相对路径，防止开放重定向 */
export function sanitizeNextPath(raw: unknown): string {
  if (typeof raw !== 'string') return getDefaultHomePath()
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login') || trimmed === '/') {
    return getDefaultHomePath()
  }
  return trimmed
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('./pages/LoginPage.vue'),
      meta: { public: true }
    },
    {
      path: '/',
      component: () => import('./layouts/AdminLayout.vue'),
      children: [
        {
          path: '',
          name: 'dashboard',
          component: () => import('./pages/DashboardPage.vue'),
          meta: { title: '主播总览' }
        },
        {
          path: 'streamers/:id',
          redirect: to => `/streamers/${String(to.params.id ?? '').toLowerCase()}/songs`
        },
        {
          path: 'streamers/:id/songs',
          name: 'streamer-songs',
          component: () => import('./pages/SongsPage.vue'),
          meta: { title: '歌曲管理' }
        },
        {
          path: 'streamers/:id/reorder',
          name: 'streamer-reorder',
          component: () => import('./pages/SongReorderPage.vue'),
          meta: { title: '调整顺序' }
        },
        {
          path: 'streamers/:id/import',
          name: 'streamer-import',
          component: () => import('./pages/ImportPage.vue'),
          meta: { title: '导入歌单' }
        },
        {
          path: 'streamers/:id/settings',
          name: 'streamer-settings',
          component: () => import('./pages/SettingsPage.vue'),
          meta: { title: '站点配置' }
        },
        {
          path: 'streamers/:id/overlay',
          name: 'streamer-overlay',
          component: () => import('./pages/OverlayPage.vue'),
          meta: { title: '滚动歌单' }
        },
        {
          path: 'streamers/:id/backups',
          name: 'streamer-backups',
          component: () => import('./pages/BackupsPage.vue'),
          meta: { title: '歌曲备份' }
        },
        {
          path: 'admin/accounts',
          name: 'admin-accounts',
          component: () => import('./pages/admin/AccountsPage.vue'),
          meta: { requiresAdmin: true, title: '账号管理' }
        },
        {
          path: 'admin/announcements',
          name: 'admin-announcements',
          component: () => import('./pages/admin/AnnouncementsPage.vue'),
          meta: { requiresAdmin: true, title: '系统公告' }
        },
        {
          path: 'admin/audit',
          name: 'admin-audit',
          component: () => import('./pages/admin/AuditPage.vue'),
          meta: { requiresAdmin: true, title: '审计日志' }
        },
        {
          path: 'about',
          name: 'about',
          component: () => import('./pages/AboutPage.vue'),
          meta: { title: '关于项目' }
        }
      ]
    },
    {
      path: '/preview/streamers/:id',
      name: 'streamer-preview',
      component: () => import('./pages/PreviewPage.vue'),
      meta: { title: '观众端实时预览' }
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('./pages/NotFoundPage.vue'),
      meta: { public: true }
    }
  ]
})

router.beforeEach(async to => {
  if (!auth.loaded) {
    await loadMe()
  }

  if (to.meta.public) {
    if (to.name === 'login' && auth.account) {
      return sanitizeNextPath(to.query.next)
    }
    return true
  }

  if (!auth.account) {
    return { name: 'login', query: { next: to.fullPath } }
  }

  // 普通主播访问根路径时直接进入自己的歌曲管理页，避免落入单卡片总览页
  if (to.name === 'dashboard' && auth.account.role === 'user' && auth.streamers.length > 0) {
    return `/streamers/${auth.streamers[0]!.id}/songs`
  }

  if (to.meta.requiresAdmin && auth.account.role !== 'admin') {
    return getDefaultHomePath()
  }

  const streamerId = typeof to.params.id === 'string' ? to.params.id.toLowerCase() : ''
  if (streamerId && !canAccessStreamer(streamerId)) {
    return getDefaultHomePath()
  }

  return true
})

registerAuthFailureHandler(err => {
  if (err.status === 401) {
    logoutLocal()
    const current = router.currentRoute.value
    if (current.name !== 'login') {
      router.push({ name: 'login', query: { next: current.fullPath } })
    }
    return
  }
  // 首登强制改密直接触发全局弹窗，不再跳转独立路由
  if (err.status === 403 && err.code === 'PASSWORD_CHANGE_REQUIRED') {
    if (auth.account) auth.account.mustChangePassword = true
  }
})
