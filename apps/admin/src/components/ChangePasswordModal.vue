<script setup lang="ts">
import { CheckCircleFilled, LogoutOutlined } from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, logout } from '../stores/auth'

const emit = defineEmits<{
  changed: []
}>()

const { message } = App.useApp()
const router = useRouter()

const isForced = computed(() => Boolean(auth.account?.mustChangePassword))
const open = computed({
  get: () => Boolean(auth.account) && (isForced.value || auth.passwordModalOpen),
  set: (v: boolean) => {
    if (!isForced.value) auth.passwordModalOpen = v
  }
})

const form = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: ''
})
const loading = ref(false)
const errorMsg = ref('')

watch(open, visible => {
  if (visible) {
    form.currentPassword = ''
    form.newPassword = ''
    form.confirmPassword = ''
    errorMsg.value = ''
  }
})

const checks = computed(() => {
  const np = form.newPassword
  return {
    length: np.length >= 8 && np.length <= 128,
    notUid: Boolean(np) && (!auth.account || np !== auth.account.uid),
    notSame: Boolean(np) && np !== form.currentPassword,
    matched: Boolean(np) && np === form.confirmPassword
  }
})

const strength = computed(() => {
  const np = form.newPassword
  if (!np) return { score: 0, label: '', color: '' }
  let score = 0
  if (np.length >= 8) score++
  if (np.length >= 12) score++
  if (/[a-z]/.test(np) && /[A-Z]/.test(np)) score++
  if (/\d/.test(np)) score++
  if (/[^a-zA-Z0-9]/.test(np)) score++
  if (score <= 2) return { score: 1, label: '较弱', color: 'var(--ant-color-error)' }
  if (score <= 3) return { score: 2, label: '中等', color: 'var(--ant-color-warning)' }
  return { score: 3, label: '高强度', color: 'var(--ant-color-success)' }
})

async function handleSubmit() {
  errorMsg.value = ''
  if (!form.currentPassword) {
    errorMsg.value = '请输入当前密码'
    return
  }
  if (!checks.value.length) {
    errorMsg.value = '新密码长度需在 8 到 128 位之间'
    return
  }
  if (!checks.value.matched) {
    errorMsg.value = '两次输入的新密码不一致'
    return
  }
  if (!checks.value.notUid) {
    errorMsg.value = '新密码不能与 B 站 UID 相同'
    return
  }
  if (!checks.value.notSame) {
    errorMsg.value = '新密码不能与当前密码相同'
    return
  }

  loading.value = true
  try {
    await unwrap(
      eden.api.auth.password.post({
        currentPassword: form.currentPassword,
        newPassword: form.newPassword
      })
    )
    if (auth.account) auth.account.mustChangePassword = false
    auth.passwordModalOpen = false
    message.success('密码修改成功，其他已登录设备已自动下线')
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
    :title="isForced ? '首次登录请修改初始密码' : '修改登录密码'"
    :closable="!isForced"
    :mask-closable="!isForced"
    :keyboard="!isForced"
    :footer="null"
    :width="440"
    destroy-on-hidden
  >
    <div class="pt-2 space-y-4">
      <a-alert
        v-if="isForced"
        type="warning"
        show-icon
        title="管理员为你开通账号或重置密码后，需先设置为个人密码方可进入后台。"
      />

      <a-alert v-if="errorMsg" type="error" show-icon :title="errorMsg" />

      <a-form layout="vertical" :model="form" @finish="handleSubmit">
        <a-form-item label="当前密码" name="currentPassword" required>
          <a-input-password
            v-model:value="form.currentPassword"
            placeholder="请输入当前密码或初始密码"
            autocomplete="current-password"
          />
        </a-form-item>

        <a-form-item label="新密码" name="newPassword" required class="mb-3">
          <a-input-password
            v-model:value="form.newPassword"
            placeholder="8–128 位，建议字母 + 数字组合"
            autocomplete="new-password"
          />
          <div v-if="form.newPassword" class="mt-2 flex items-center gap-2">
            <div class="flex-1 grid grid-cols-3 gap-1">
              <span
                v-for="n in 3"
                :key="n"
                class="h-1 rounded-[2px] transition-colors duration-150"
                :style="{
                  backgroundColor: n <= strength.score ? strength.color : 'var(--ant-color-fill-secondary)'
                }"
              />
            </div>
            <span class="text-xs font-600 shrink-0" :style="{ color: strength.color }">
              {{ strength.label }}
            </span>
          </div>
        </a-form-item>

        <a-form-item label="确认新密码" name="confirmPassword" required class="mb-3">
          <a-input-password
            v-model:value="form.confirmPassword"
            placeholder="请再次输入新密码"
            autocomplete="new-password"
          />
        </a-form-item>

        <div
          class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-3 mb-4 grid grid-cols-2 gap-1.5 text-xs"
        >
          <div class="flex items-center gap-1.5" :class="checks.length ? 'a-color-success' : 'a-color-text-tertiary'">
            <CheckCircleFilled class="text-[11px]" />
            <span>长度 8–128 位</span>
          </div>
          <div class="flex items-center gap-1.5" :class="checks.matched ? 'a-color-success' : 'a-color-text-tertiary'">
            <CheckCircleFilled class="text-[11px]" />
            <span>两次输入一致</span>
          </div>
          <div class="flex items-center gap-1.5" :class="checks.notUid ? 'a-color-success' : 'a-color-text-tertiary'">
            <CheckCircleFilled class="text-[11px]" />
            <span>不与 UID 相同</span>
          </div>
          <div class="flex items-center gap-1.5" :class="checks.notSame ? 'a-color-success' : 'a-color-text-tertiary'">
            <CheckCircleFilled class="text-[11px]" />
            <span>不同于当前密码</span>
          </div>
        </div>

        <div class="flex items-center justify-between pt-1">
          <a-button v-if="isForced" danger type="text" @click="handleLogout">
            <template #icon><LogoutOutlined /></template>
            退出登录
          </a-button>
          <a-button v-else @click="open = false">取消</a-button>

          <a-button type="primary" html-type="submit" :loading="loading">确认更新密码</a-button>
        </div>
      </a-form>
    </div>
  </a-modal>
</template>
