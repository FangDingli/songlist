<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'antdv-next'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, logout } from '../stores/auth'

const router = useRouter()

const form = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
})
const loading = ref(false)
const errorMsg = ref('')

const isForced = computed(() => Boolean(auth.account?.mustChangePassword))

async function handleSubmit() {
  errorMsg.value = ''
  if (!form.currentPassword) {
    errorMsg.value = '请输入当前密码'
    return
  }
  if (form.newPassword.length < 10 || form.newPassword.length > 128) {
    errorMsg.value = '新密码长度需在 10 到 128 位之间'
    return
  }
  if (form.newPassword !== form.confirmPassword) {
    errorMsg.value = '两次输入的新密码不一致'
    return
  }
  if (auth.account && form.newPassword === auth.account.uid) {
    errorMsg.value = '新密码不能与 B 站 UID 相同'
    return
  }
  if (form.newPassword === form.currentPassword) {
    errorMsg.value = '新密码不能与当前密码相同'
    return
  }

  loading.value = true
  try {
    await unwrap(
      eden.api.auth.password.post({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      }),
    )
    if (auth.account) auth.account.mustChangePassword = false
    message.success('密码修改成功，其他设备的登录会话已失效')
    await router.replace('/')
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.message : '修改密码失败'
  } finally {
    loading.value = false
  }
}

async function handleLogout() {
  await logout()
  router.replace({ name: 'login' })
}
</script>

<template>
  <main class="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
    <a-card class="w-full max-w-440px shadow-sm">
      <div class="mb-5">
        <h1 class="text-xl font-600 text-[#1F1F1F] m-0">
          {{ isForced ? '首次登录请先修改密码' : '修改密码' }}
        </h1>
        <p class="text-sm text-[#595959] mt-1 mb-0">
          账号 UID：{{ auth.account?.uid }} · 新密码需 10-128 位且不能与 UID 相同
        </p>
      </div>

      <a-alert
        v-if="isForced"
        type="warning"
        show-icon
        title="为了账号安全，首次登录或重置密码后必须完成改密才能进入后台。"
        class="mb-4"
      />

      <a-alert
        v-if="errorMsg"
        type="error"
        show-icon
        :title="errorMsg"
        class="mb-4"
      />

      <a-form layout="vertical" :model="form" @finish="handleSubmit">
        <a-form-item label="当前密码" name="currentPassword" required>
          <a-input-password
            v-model:value="form.currentPassword"
            placeholder="请输入当前密码"
            autocomplete="current-password"
          />
        </a-form-item>

        <a-form-item label="新密码（10-128 位）" name="newPassword" required>
          <a-input-password
            v-model:value="form.newPassword"
            placeholder="请输入至少 10 位强密码"
            autocomplete="new-password"
          />
        </a-form-item>

        <a-form-item label="确认新密码" name="confirmPassword" required>
          <a-input-password
            v-model:value="form.confirmPassword"
            placeholder="请再次输入新密码"
            autocomplete="new-password"
          />
        </a-form-item>

        <div class="flex items-center justify-between gap-2 mt-2">
          <a-button v-if="!isForced" @click="router.push('/')">返回工作台</a-button>
          <a-button v-else type="link" danger class="px-0" @click="handleLogout">退出登录</a-button>

          <a-button type="primary" html-type="submit" :loading="loading">
            确认修改
          </a-button>
        </div>
      </a-form>
    </a-card>
  </main>
</template>
