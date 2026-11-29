<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { message } from 'antdv-next'
import { LockOutlined, UserOutlined } from '@antdv-next/icons'
import { ApiError } from '../api/client'
import { sanitizeNextPath } from '../router'
import { auth, login } from '../stores/auth'

const route = useRoute()
const router = useRouter()

const form = reactive({
  uid: '',
  password: '',
})
const loading = ref(false)
const errorMsg = ref('')

async function handleSubmit() {
  errorMsg.value = ''
  const uid = form.uid.trim()
  if (!/^\d{1,20}$/.test(uid)) {
    errorMsg.value = '请输入有效的 B 站 UID（纯数字）'
    return
  }
  if (!form.password) {
    errorMsg.value = '请输入密码'
    return
  }

  loading.value = true
  try {
    await login(uid, form.password)
    message.success('登录成功')
    if (auth.account?.mustChangePassword) {
      await router.replace({ name: 'change-password' })
      return
    }
    await router.replace(sanitizeNextPath(route.query.next))
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '登录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
    <a-card class="w-full max-w-400px shadow-sm">
      <div class="text-center mb-6">
        <h1 class="text-xl font-600 text-[#1F1F1F] m-0">歌单管理后台</h1>
        <p class="text-sm text-[#595959] mt-1 mb-0">请使用 B 站 UID 与密码登录</p>
      </div>

      <a-alert
        v-if="errorMsg"
        type="error"
        show-icon
        :title="errorMsg"
        class="mb-4"
      />

      <a-form layout="vertical" :model="form" @finish="handleSubmit">
        <a-form-item label="B 站 UID" name="uid" required>
          <a-input
            v-model:value="form.uid"
            inputmode="numeric"
            placeholder="请输入 B 站 UID"
            autocomplete="username"
            size="large"
          >
            <template #prefix><UserOutlined class="text-gray-400" /></template>
          </a-input>
        </a-form-item>

        <a-form-item label="密码" name="password" required>
          <a-input-password
            v-model:value="form.password"
            placeholder="请输入密码"
            autocomplete="current-password"
            size="large"
          >
            <template #prefix><LockOutlined class="text-gray-400" /></template>
          </a-input-password>
        </a-form-item>

        <a-button
          type="primary"
          html-type="submit"
          block
          size="large"
          :loading="loading"
        >
          登录
        </a-button>
      </a-form>

      <p class="text-xs text-center text-gray-500 mt-4 mb-0">
        无自助注册入口；开通账号或忘记密码请联系管理员。
      </p>
    </a-card>
  </main>
</template>
