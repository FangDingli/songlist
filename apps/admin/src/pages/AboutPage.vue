<script setup lang="ts">
import {
  CloudUploadOutlined,
  CoffeeOutlined,
  CustomerServiceOutlined,
  HistoryOutlined,
  MessageOutlined,
  PictureOutlined,
  PlaySquareOutlined,
  QrcodeOutlined,
  ThunderboltOutlined
} from '@antdv-next/icons'
import qqContactQr from '../assets/contact/qq.png'
import wechatContactQr from '../assets/contact/wechat.png'
import SupportQrPanel from '../components/SupportQrPanel.vue'

/** 显式传入 items 并保持 classes 引用稳定，规避 @v-c/image PreviewGroup 收集子图注册时的递归更新死循环 */
const contactPreviewItems = [qqContactQr, wechatContactQr]

const contactImageClasses = {
  root: 'w-full flex items-center justify-center overflow-hidden rounded-[4px]',
  image: 'w-full! max-h-320px object-contain rounded-[4px] select-none'
}

const highlights = [
  {
    icon: ThunderboltOutlined,
    title: '纯静态观众端，秒开高可用',
    desc: '后台维护与观众端展示彻底隔离；发布后产出纯静态 JSON 与 WebP 资产推送至全球边缘节点，高峰期也稳如磐石。'
  },
  {
    icon: CloudUploadOutlined,
    title: '多平台歌单无缝迁移',
    desc: '支持标准 Excel 模板一键导入导出，也支持直接拉取 songlist.cc、2some、suki 等外部歌单并智能比对去重。'
  },
  {
    icon: PictureOutlined,
    title: '双端背景裁剪与实时预览',
    desc: '宽屏（电脑）与窄屏（手机）背景图独立上传与在线裁剪，后台内置与观众端 100% 一致的实时预览，所见即所得。'
  },
  {
    icon: PlaySquareOutlined,
    title: 'OBS 直播滚动歌单挂件',
    desc: '可视化配置字体、配色、滚动速度与曲目筛选条件，一键生成透明底链接直接添加到 OBS 浏览器源即可开播。'
  },
  {
    icon: QrcodeOutlined,
    title: '个性化歌单二维码海报',
    desc: '自动融合主播主题色、头像与自定义配色，一键导出高清二维码，方便放在直播间画面或动态简介中。'
  },
  {
    icon: HistoryOutlined,
    title: '软删除与发布前自动备份',
    desc: '误删单曲可随时从回收状态恢复；每次发布前系统自动留存歌曲快照，支持一键回滚，维护歌单零心理负担。'
  }
]
</script>

<template>
  <div class="space-y-5">
    <!-- 顶部标题 -->
    <div>
      <div class="console-eyebrow">ABOUT · SONGLIST</div>
      <h1 class="text-xl font-600 a-color-text mt-1 mb-0">关于歌单管理台</h1>
      <p class="text-xs a-color-text-secondary mt-1 mb-0">
        本系统代码 100% 由 LLM 生成，感谢 Gemini4 Neon 。 当然，开发者本身拥有多年在职开发经验，无需过多担心。
      </p>
    </div>

    <!-- 项目定位与使用流程 -->
    <section
      class="console-panel p-5 space-y-4"
      style="border-left-width: 3px; border-left-color: var(--ant-color-primary)"
    >
      <div class="flex items-start gap-3.5">
        <span
          class="w-10 h-10 rounded-[8px] inline-flex items-center justify-center shrink-0"
          style="background-color: var(--studio-ink); color: var(--ant-color-bg-container)"
        >
          <CustomerServiceOutlined class="text-lg" />
        </span>
        <div class="min-w-0 space-y-1.5">
          <div class="flex items-center gap-2 flex-wrap">
            <h2 class="text-base font-600 a-color-text m-0">多主播歌单系统（VUPSong）</h2>
            <ATag color="processing" class="m-0! font-mono text-[11px]!">v0.1.0</ATag>
          </div>
          <p class="text-[13px] leading-relaxed a-color-text-secondary m-0">
            一套专为虚拟主播与音乐主播打造的歌单维护与展示平台。旨在让不熟悉代码和服务器的主播也能像编辑表格一样轻松维护曲库，同时为观众提供清爽、稳定、免登录秒开的点歌单体验。
          </p>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
        <div class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-3">
          <div class="text-[11px] font-mono font-600 a-color-primary">STEP 01</div>
          <div class="text-sm font-600 a-color-text mt-1">随心维护草稿</div>
          <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
            新增、编辑、导入或调整歌曲顺序时，所有修改都会先保存在后台草稿中，不会影响正在看歌单的观众。
          </p>
        </div>
        <div class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-3">
          <div class="text-[11px] font-mono font-600 a-color-primary">STEP 02</div>
          <div class="text-sm font-600 a-color-text mt-1">所见即所得预览</div>
          <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
            随时点击「预览」查看观众端真实效果，搭配主题色、双端背景图和 OBS 滚动挂件打造专属风格。
          </p>
        </div>
        <div class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary px-3.5 py-3">
          <div class="text-[11px] font-mono font-600 a-color-primary">STEP 03</div>
          <div class="text-sm font-600 a-color-text mt-1">一键发布上线</div>
          <p class="text-xs a-color-text-secondary mt-1 mb-0 leading-relaxed">
            确认无误后点击顶栏「发布更新」，系统自动备份快照并同步到全球静态节点，观众刷新即可看到最新歌单。
          </p>
        </div>
      </div>
    </section>

    <!-- 核心特性 6 格卡片 -->
    <section class="space-y-3">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-600 a-color-text m-0">核心功能特性</h2>
        <span class="text-xs a-color-text-tertiary">为日常开播与维护而设计</span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <div v-for="item in highlights" :key="item.title" class="console-panel p-4 flex items-start gap-3">
          <span
            class="w-8 h-8 rounded-[6px] a-bg-primary-bg a-color-primary inline-flex items-center justify-center shrink-0 mt-0.5"
          >
            <component :is="item.icon" class="text-base" />
          </span>
          <div class="min-w-0">
            <div class="text-sm font-600 a-color-text">{{ item.title }}</div>
            <p class="text-xs a-color-text-secondary leading-relaxed mt-1 mb-0">{{ item.desc }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- 技术架构说明 -->
    <section class="console-panel p-5 space-y-3">
      <h2 class="text-sm font-600 a-color-text m-0">架构与技术栈</h2>
      <ADescriptions bordered size="small" :column="{ xs: 1, sm: 2 }">
        <ADescriptionsItem label="架构模式">读写分离（后台维护 → 静态发布）</ADescriptionsItem>
        <ADescriptionsItem label="观众端托管">Cloudflare Workers Static Assets</ADescriptionsItem>
        <ADescriptionsItem label="前端框架">Vue 3.5 · TypeScript · UnoCSS · Vite 8</ADescriptionsItem>
        <ADescriptionsItem label="后台组件库">Antdv-Next（原生明暗主题支持）</ADescriptionsItem>
        <ADescriptionsItem label="后端与存储">Bun · Elysia · Drizzle ORM · SQLite (WAL)</ADescriptionsItem>
        <ADescriptionsItem label="数据安全">每日定时备份 · 发布前自动快照 · 会话 CSRF 防护</ADescriptionsItem>
      </ADescriptions>
    </section>

    <!-- 联系与反馈（QQ + 微信好友二维码） -->
    <section class="console-panel p-5 space-y-4">
      <div class="flex items-start justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-2">
          <MessageOutlined class="a-color-primary text-base" />
          <h2 class="text-sm font-600 a-color-text m-0">联系作者与问题反馈</h2>
        </div>
        <span class="text-xs a-color-text-tertiary">扫码添加好友</span>
      </div>

      <p class="text-xs leading-relaxed a-color-text-secondary m-0">
        使用过程中遇到任何问题、需要协助迁移歌单或有新的功能建议，都可以直接扫码加好友联系我。
      </p>

      <AImagePreviewGroup :items="contactPreviewItems">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div
            class="rounded-[8px] border a-border-border-secondary a-bg-container overflow-hidden flex flex-col"
            style="border-top-width: 3px; border-top-color: #1677ff"
          >
            <div class="px-3.5 py-2.5 border-b a-border-border-secondary flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">QQ 好友</span>
              <ATag color="processing" class="m-0! text-[11px]!">QQ</ATag>
            </div>
            <div class="p-3.5 flex-1 flex flex-col items-center justify-center">
              <div class="bg-white rounded-[6px] p-2 border border-black/6 w-full flex items-center justify-center">
                <AImage :src="qqContactQr" alt="QQ 好友二维码" :classes="contactImageClasses" />
              </div>
              <span class="text-xs a-color-text-tertiary mt-2.5">打开手机 QQ 扫码添加好友（点击可查看大图）</span>
            </div>
          </div>

          <div
            class="rounded-[8px] border a-border-border-secondary a-bg-container overflow-hidden flex flex-col"
            style="border-top-width: 3px; border-top-color: #07c160"
          >
            <div class="px-3.5 py-2.5 border-b a-border-border-secondary flex items-center justify-between gap-2">
              <span class="text-sm font-600 a-color-text">微信好友</span>
              <ATag color="success" class="m-0! text-[11px]!">WeChat</ATag>
            </div>
            <div class="p-3.5 flex-1 flex flex-col items-center justify-center">
              <div class="bg-white rounded-[6px] p-2 border border-black/6 w-full flex items-center justify-center">
                <AImage :src="wechatContactQr" alt="微信好友二维码" :classes="contactImageClasses" />
              </div>
              <span class="text-xs a-color-text-tertiary mt-2.5">打开微信「扫一扫」添加好友（点击可查看大图）</span>
            </div>
          </div>
        </div>
      </AImagePreviewGroup>
    </section>

    <!-- 支持作者（微信 + 支付宝收款码） -->
    <section class="console-panel p-5 space-y-4">
      <div class="flex items-start justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-2">
          <CoffeeOutlined class="a-color-primary text-base" />
          <h2 class="text-sm font-600 a-color-text m-0">支持项目维护</h2>
        </div>
        <span class="text-xs a-color-text-tertiary">自愿随心 · 永久免费使用</span>
      </div>

      <p class="text-xs leading-relaxed a-color-text-secondary m-0">
        本系统由个人利用业余时间开发并持续维护，域名与服务器费用均由个人承担。如果你觉得这套歌单系统顺手好用，愿意请作者喝杯咖啡助力服务器续费，可以扫描下方任意收款码支持，非常感谢！
      </p>

      <SupportQrPanel />
    </section>
  </div>
</template>
