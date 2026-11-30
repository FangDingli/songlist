<script setup lang="ts">
import { useRouter } from 'vue-router'
import { getDefaultHomePath } from '../stores/auth'

const router = useRouter()
</script>

<template>
  <main class="min-h-screen studio-shell flex items-center justify-center p-6">
    <a-result status="404" title="404" sub-title="抱歉，你访问的后台页面不存在。">
      <template #extra>
        <a-button type="primary" @click="router.push(getDefaultHomePath())">返回工作台</a-button>
      </template>
    </a-result>
  </main>
</template>
