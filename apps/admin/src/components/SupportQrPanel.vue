<script setup lang="ts">
import { computed } from 'vue'
import alipayQr from '../assets/donate/alipay.jpg'
import wechatQr from '../assets/donate/wechat.png'

const props = withDefaults(
  defineProps<{
    /** 紧凑模式（用于弹窗）；常规模式（用于关于页面） */
    compact?: boolean
  }>(),
  {
    compact: false
  }
)

/**
 * 显式传入 items 并保持 classes 对象引用稳定：
 * @v-c/image 的 PreviewGroup 在收集子 AImage 注册信息后会触发自身重渲染，
 * 若子 AImage 使用内联 :classes="{ ... }" 字面量，会引发 AImage 重渲染 →
 * useRegisterImage 重新注册 → PreviewGroup 再重渲染的死循环（生产环境会直接卡死页面）。
 */
const previewItems = [wechatQr, alipayQr]

const imageClasses = computed(() => ({
  root: 'w-full flex items-center justify-center overflow-hidden rounded-[4px]',
  image: props.compact
    ? 'w-full! max-h-270px object-contain rounded-[4px] select-none'
    : 'w-full! max-h-320px object-contain rounded-[4px] select-none'
}))
</script>

<template>
  <AImagePreviewGroup :items="previewItems">
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <!-- 微信收款码 -->
      <div
        class="rounded-[8px] border a-border-border-secondary a-bg-container overflow-hidden flex flex-col"
        style="border-top-width: 3px; border-top-color: #07c160"
      >
        <div class="px-3.5 py-2.5 border-b a-border-border-secondary flex items-center justify-between gap-2">
          <span class="text-sm font-600 a-color-text">微信赞赏 / 收款</span>
          <ATag color="success" class="m-0! text-[11px]!">WeChat</ATag>
        </div>
        <div class="p-3.5 flex-1 flex flex-col items-center justify-center">
          <div class="bg-white rounded-[6px] p-2 border border-black/6 w-full flex items-center justify-center">
            <AImage :src="wechatQr" alt="微信收款码" :classes="imageClasses" />
          </div>
          <span class="text-xs a-color-text-tertiary mt-2.5">打开微信「扫一扫」支持作者（点击可查看大图）</span>
        </div>
      </div>

      <!-- 支付宝收款码 -->
      <div
        class="rounded-[8px] border a-border-border-secondary a-bg-container overflow-hidden flex flex-col"
        style="border-top-width: 3px; border-top-color: #1677ff"
      >
        <div class="px-3.5 py-2.5 border-b a-border-border-secondary flex items-center justify-between gap-2">
          <span class="text-sm font-600 a-color-text">支付宝收款</span>
          <ATag color="processing" class="m-0! text-[11px]!">Alipay</ATag>
        </div>
        <div class="p-3.5 flex-1 flex flex-col items-center justify-center">
          <div class="bg-white rounded-[6px] p-2 border border-black/6 w-full flex items-center justify-center">
            <AImage :src="alipayQr" alt="支付宝收款码" :classes="imageClasses" />
          </div>
          <span class="text-xs a-color-text-tertiary mt-2.5">打开支付宝「扫一扫」支持作者（点击可查看大图）</span>
        </div>
      </div>
    </div>
  </AImagePreviewGroup>
</template>
