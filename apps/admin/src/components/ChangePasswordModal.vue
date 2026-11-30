<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { message } from 'antdv-next'
import { KeyOutlined, LogoutOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, logout } from '../stores/auth'

const emit = defineEmits<{
  changed: []
}>()

const router = useRouter()

const isForced = computed(() => Boolean(auth.account?.mustChangePassword))
const open = computed({
  get: () => Boolean(auth.account) && (isForced.value || auth.passwordModalOpen),
  set: (v: boolean) => {
    if (!isForced.value) auth.passwordModalOpen = v
  },
})

const form = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
})
const loading = ref(false)
const errorMsg = ref('')

watch(open, (visible) => {
  if (visible) {
    form.currentPassword = ''
    form.newPassword = ''
    form.confirmPassword = ''
    errorMsg.value = ''
  }
})

async function handleSubmit() {
  errorMsg.value = ''
  if (!form.currentPassword) {
    errorMsg.value = '请输入当前密码'
    return
  }
  if (form.newPassword.length < 8 || form.newPassword.length > 128) {
    errorMsg.value = '新密码长度需在 8 到 128 位之间'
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
    auth.passwordModalOpen = false
    message.success('密码修改成功，其他设备的登录会话已失效')
    emit('changed')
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
  <a-modal
    v-model:open="open"
    :closable="!isForced"
    :mask-closable="!isForced"
    :keyboard="!isForced"
    :footer="null"
    :width="440"
    destroy-on-hidden
  >
    <template #title>
      <div class="flex items-center gap-2">
        <KeyOutlined class="text-[#1677FF]" />
        <span>{{ isForced ? '首次登录请先修改密码' : '修改登录密码' }}</span>
      </div>
    </template>

    <div class="pt-2 space-y-4">
      <a-alert
        v-if="isForced"
        type="warning"
        show-icon
        title="为了账号安全，首次登录或管理员重置密码后必须完成改密才能继续操作。"
      />

      <a-alert
        v-if="errorMsg"
        type="error"
        show-icon
        :title="errorMsg"
      />

      <a-form layout="vertical" :model="form" @finish="handleSubmit">
        <a-form-item label="当前密码" name="currentPassword" required>
          <a-input-password
            v-model:value="form.currentPassword"
            placeholder="请输入当前密码"
            autocomplete="current-password"
          />
        </a-form-item>

        <a-form-item label="新密码（8-128 位，不能与 UID 相同）" name="newPassword" required>
          <a-input-password
            v-model:value="form.newPassword"
            placeholder="请输入至少 8 位密码"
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

        <div class="flex items-center justify-between pt-2">
          <a-button v-if="isForced" danger type="text" @click="handleLogout">
            <template #icon><LogoutOutlined /></template>
            退出登录
          </a-button>
          <a-button v-else @click="open = false">取消</a-button>

          <a-button type="primary" html-type="submit" :loading="loading">
            确认修改
          </a-button>
        </div>
      </a-form>
    </div>
  </a-modal>
</template>
