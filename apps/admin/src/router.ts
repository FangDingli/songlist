import { createRouter, createWebHistory } from 'vue-router'
import { registerAuthFailureHandler } from './api/client'
import { auth, canAccessStreamer, loadMe, logoutLocal } from './stores/auth'

/** 校验跳转目标仅限站内相对路径，防止开放重定向 */
export function sanitizeNextPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/'
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login')) {
    return '/'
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
      meta: { public: true },
    },
    {
      path: '/change-password',
      name: 'change-password',
      component: () => import('./pages/ChangePasswordPage.vue'),
      meta: { allowMustChangePassword: true },
    },
    {
      path: '/',
      component: () => import('./layouts/AdminLayout.vue'),
      children: [
        {
          path: '',
          name: 'dashboard',
          component: () => import('./pages/DashboardPage.vue'),
        },
        {
          path: 'streamers/:id/songs',
          name: 'streamer-songs',
          component: () => import('./pages/SongsPage.vue'),
        },
        {
          path: 'streamers/:id/settings',
          name: 'streamer-settings',
          component: () => import('./pages/SettingsPage.vue'),
        },
        {
          path: 'streamers/:id/backups',
          name: 'streamer-backups',
          component: () => import('./pages/BackupsPage.vue'),
        },
        {
          path: 'admin/accounts',
          name: 'admin-accounts',
          component: () => import('./pages/admin/AccountsPage.vue'),
          meta: { requiresAdmin: true },
        },
        {
          path: 'admin/audit',
          name: 'admin-audit',
          component: () => import('./pages/admin/AuditPage.vue'),
          meta: { requiresAdmin: true },
        },
      ],
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('./pages/NotFoundPage.vue'),
      meta: { public: true },
    },
  ],
})

router.beforeEach(async (to) => {
  if (!auth.loaded) {
    await loadMe()
  }

  if (to.meta.public) {
    if (to.name === 'login' && auth.account) {
      if (auth.account.mustChangePassword) return { name: 'change-password' }
      return sanitizeNextPath(to.query.next)
    }
    return true
  }

  if (!auth.account) {
    return { name: 'login', query: { next: to.fullPath } }
  }

  if (auth.account.mustChangePassword && !to.meta.allowMustChangePassword) {
    return { name: 'change-password' }
  }

  if (to.meta.requiresAdmin && auth.account.role !== 'admin') {
    return { name: 'dashboard' }
  }

  const streamerId = typeof to.params.id === 'string' ? to.params.id.toLowerCase() : ''
  if (streamerId && !canAccessStreamer(streamerId)) {
    return { name: 'dashboard' }
  }

  return true
})

registerAuthFailureHandler((err) => {
  if (err.status === 401) {
    logoutLocal()
    const current = router.currentRoute.value
    if (current.name !== 'login') {
      router.push({ name: 'login', query: { next: current.fullPath } })
    }
    return
  }
  if (err.status === 403 && err.code === 'PASSWORD_CHANGE_REQUIRED') {
    if (auth.account) auth.account.mustChangePassword = true
    if (router.currentRoute.value.name !== 'change-password') {
      router.push({ name: 'change-password' })
    }
  }
})
