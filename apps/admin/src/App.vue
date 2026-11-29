<script setup lang="ts">
import zhCN from 'antdv-next/locale/zh_CN'
</script>

<template>
  <a-config-provider
    :locale="zhCN"
    :theme="{
      token: {
        colorPrimary: '#1677FF',
      },
    }"
  >
    <router-view />
  </a-config-provider>
</template>
