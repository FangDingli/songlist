<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { message } from 'antdv-next'
import {
  CheckCircleOutlined,
  HistoryOutlined,
  LockOutlined,
  RocketOutlined,
  SoundOutlined,
  UserOutlined,
} from '@antdv-next/icons'
import { ApiError } from '../api/client'
import { sanitizeNextPath } from '../router'
import { login } from '../stores/auth'
import ThemeToggle from '../components/ThemeToggle.vue'

const route = useRoute()
const router = useRouter()

const form = reactive({
  identifier: '',
  password: '',
})
const loading = ref(false)
const errorMsg = ref('')

async function handleSubmit() {
  errorMsg.value = ''
  const identifier = form.identifier.trim()
  if (!identifier) {
    errorMsg.value = '请输入主播 ID、B 站 UID 或管理员账号'
    return
  }
  if (!form.password) {
    errorMsg.value = '请输入密码'
    return
  }

  loading.value = true
  try {
    await login(identifier, form.password)
    message.success('登录成功')
    await router.replace(sanitizeNextPath(route.query.next))
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="min-h-screen login-aurora flex flex-col items-center justify-center p-4 sm:p-6 relative">
    <!-- 右上角主题切换 -->
    <div class="fixed top-4 right-4 z-10">
      <div class="studio-surface rounded-full p-0.5">
        <ThemeToggle />
      </div>
    </div>

    <div class="w-full max-w-880px studio-surface overflow-hidden grid grid-cols-1 lg:grid-cols-12">
      <!-- 左侧品牌展示区 -->
      <section
        class="hidden lg:flex lg:col-span-5 flex-col justify-between p-8 text-white relative overflow-hidden"
        style="background: linear-gradient(155deg, #1d4ed8 0%, #3730a3 55%, #1e1b4b 100%);"
      >
        <div class="relative z-10 space-y-6">
          <div class="inline-flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-white/15 backdrop-blur flex items-center justify-center border border-white/20">
              <SoundOutlined class="text-xl" />
            </div>
            <div>
              <div class="font-600 text-base leading-tight">Songlist Studio</div>
              <div class="text-xs text-blue-200/80">多主播点歌单管理台</div>
            </div>
          </div>

          <div class="space-y-2 pt-2">
            <h1 class="text-2xl font-700 leading-snug m-0 text-white">
              轻松维护歌单，<br />一键静态发布。
            </h1>
            <p class="text-sm text-blue-100/80 leading-relaxed m-0">
              管理侧数据库化，观众侧纯静态直出；随时编辑与预览，发布后即时生效。
            </p>
          </div>

          <div class="space-y-3 pt-2 text-sm text-blue-50/90">
            <div class="flex items-start gap-2.5">
              <RocketOutlined class="mt-0.5 text-blue-200 shrink-0" />
              <span>观众页静态 JSON 托管，零延迟访问不受后台波动影响</span>
            </div>
            <div class="flex items-start gap-2.5">
              <HistoryOutlined class="mt-0.5 text-blue-200 shrink-0" />
              <span>每次发布自动保留最近 2 份歌曲快照，误操作一键恢复</span>
            </div>
            <div class="flex items-start gap-2.5">
              <CheckCircleOutlined class="mt-0.5 text-blue-200 shrink-0" />
              <span>支持 Excel 模板导入、个性化主题色与双端 WebP 背景图</span>
            </div>
          </div>
        </div>

        <div class="relative z-10 text-xs text-blue-200/70 pt-6 border-t border-white/15">
          VUP Songlist · Creator Console
        </div>
      </section>

      <!-- 右侧登录表单区 -->
      <section class="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
        <div class="mb-6">
          <div class="flex items-center gap-2.5 lg:hidden mb-4">
            <div class="w-9 h-9 rounded-lg brand-gradient-badge text-white flex items-center justify-center">
              <SoundOutlined class="text-lg" />
            </div>
            <span class="font-600 text-base studio-text">Songlist Studio</span>
          </div>

          <h2 class="text-2xl font-600 studio-text m-0">欢迎回来</h2>
          <p class="text-sm studio-text-secondary mt-1.5 mb-0">
            支持使用 <strong>主播 ID</strong>、<strong>B 站 UID</strong> 或管理员账号 <code>admin</code> 登录
          </p>
        </div>

        <a-alert
          v-if="errorMsg"
          type="error"
          show-icon
          :title="errorMsg"
          class="mb-4"
        />

        <a-form layout="vertical" :model="form" @finish="handleSubmit">
          <a-form-item label="登录账号" name="identifier" required>
            <a-input
              v-model:value="form.identifier"
              placeholder="输入主播 ID（如 shio）、B 站 UID 或 admin"
              autocomplete="username"
              size="large"
              allow-clear
            >
              <template #prefix><UserOutlined class="studio-text-muted" /></template>
            </a-input>
          </a-form-item>

          <a-form-item label="密码" name="password" required>
            <a-input-password
              v-model:value="form.password"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              size="large"
            >
              <template #prefix><LockOutlined class="studio-text-muted" /></template>
            </a-input-password>
          </a-form-item>

          <a-button
            type="primary"
            html-type="submit"
            block
            size="large"
            class="mt-2 h-11 font-500"
            :loading="loading"
          >
            登录工作台
          </a-button>
        </a-form>

        <div class="mt-6 pt-4 border-t studio-border text-xs studio-text-muted flex items-center justify-between gap-2 flex-wrap">
          <span>无自助注册入口</span>
          <span>开通歌单或忘记密码请联系管理员</span>
        </div>
      </section>
    </div>
  </main>
</template>
