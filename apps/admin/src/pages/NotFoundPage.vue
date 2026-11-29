<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()
</script>

<template>
  <main class="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-6">
    <a-result status="404" title="404" sub-title="抱歉，你访问的后台页面不存在。">
      <template #extra>
        <a-button type="primary" @click="router.push('/')">返回首页</a-button>
      </template>
    </a-result>
  </main>
</template>
