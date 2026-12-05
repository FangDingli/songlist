<script setup lang="ts">
import { ArrowLeftOutlined } from '@antdv-next/icons'
import { useRouter } from 'vue-router'
import { getDefaultHomePath } from '../stores/auth'

const router = useRouter()
</script>

<template>
  <main class="min-h-screen a-bg-layout flex items-center justify-center p-6">
    <div class="console-panel max-w-460px w-full px-6 py-4">
      <AResult status="404" title="404" subTitle="你访问的后台页面不存在，或对应主播路径已变更。">
        <template #extra>
          <AButton type="primary" @click="router.push(getDefaultHomePath())">
            <template #icon><ArrowLeftOutlined /></template>
            返回工作台
          </AButton>
        </template>
      </AResult>
    </div>
  </main>
</template>
