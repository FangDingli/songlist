<script setup lang="ts">
import type { TourProps } from 'antdv-next'
import { computed, h, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { auth } from '../stores/auth'

const emit = defineEmits<{
  /** 通知外层引导是否处于激活/即将弹出状态，以便暂缓未读公告自动弹窗 */
  activeChange: [active: boolean]
}>()

const route = useRoute()
const router = useRouter()

const open = ref(false)
const current = ref(0)
const pendingAutoStart = ref(false)
let autoStartTimer: ReturnType<typeof setTimeout> | null = null

const isStreamerUser = computed(() => auth.account?.role === 'user' && !auth.account.mustChangePassword)
const ownStreamerId = computed(() => auth.streamers[0]?.id ?? '')

function storageKey(uid: string): string {
  return `songlist:onboarding-tour:v1:${uid}`
}

function hasCompletedTour(uid: string): boolean {
  try {
    return localStorage.getItem(storageKey(uid)) === 'done'
  } catch {
    return false
  }
}

function markTourCompleted(): void {
  const uid = auth.account?.uid
  if (!uid) return
  try {
    localStorage.setItem(storageKey(uid), 'done')
  } catch {
    /* 隐私模式或禁用存储时忽略 */
  }
}

/** 查询可见的目标 DOM；若元素隐藏（如移动端折叠侧栏）则返回 null 居中展示，避免箭头指向屏幕外 */
function findVisibleTarget(selector: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return null
  return el
}

const steps = computed<NonNullable<TourProps['steps']>>(() => [
  {
    title: '欢迎来到歌单管理台 👋',
    description: () =>
      h('div', { class: 'space-y-2 text-[13px] leading-relaxed' }, [
        h('p', { class: 'm-0' }, '花 30 秒了解一下怎么维护你的专属歌单，零基础也能轻松上手！'),
        h(
          'div',
          { class: 'rounded-[6px] px-3 py-2 a-bg-fill-quaternary border a-border-border-secondary text-xs space-y-1' },
          [
            h('div', { class: 'font-600 a-color-text' }, '只需要记住一句话：'),
            h(
              'div',
              { class: 'a-color-text-secondary' },
              '平时改歌单都只是「草稿」，确认没问题后点顶栏「发布更新」才会同步给观众看。'
            )
          ]
        )
      ]),
    target: null,
    nextButtonProps: { children: '开始了解' }
  },
  {
    title: '① 左侧功能菜单',
    description: () =>
      h('div', { class: 'space-y-1.5 text-[13px] leading-relaxed' }, [
        h('p', { class: 'm-0' }, '你的所有歌单工具都在这里：'),
        h('ul', { class: 'm-0 pl-4 space-y-1 text-xs a-color-text-secondary' }, [
          h('li', null, '「歌曲管理」：增删改查每一首歌，日常最常用'),
          h('li', null, '「调整顺序」：拖拽决定观众看到的前后顺序'),
          h('li', null, '「导入歌单」：一键导入 Excel 或外部歌单链接'),
          h('li', null, '「站点配置」：改标题、主题色、背景图和点歌指令'),
          h('li', null, '「滚动歌单」：生成 OBS 透明底直播挂件'),
          h('li', null, '「歌曲备份」：误操作时随时恢复到之前的快照')
        ])
      ]),
    placement: 'right',
    target: () => findVisibleTarget('[data-tour="sidebar-nav"]'),
    prevButtonProps: { children: '上一步' },
    nextButtonProps: { children: '下一步' }
  },
  {
    title: '② 新增、导入与实时预览',
    description: () =>
      h('div', { class: 'space-y-1.5 text-[13px] leading-relaxed' }, [
        h(
          'p',
          { class: 'm-0' },
          '你可以点「新增歌曲」逐首添加，或点「导入向导」直接从 Excel、songlist.cc、2some、suki 批量导入。'
        ),
        h(
          'p',
          { class: 'm-0 text-xs a-color-text-secondary' },
          '改完后随时点「预览」看看观众页真实效果，点「二维码」还能生成专属歌单海报！'
        )
      ]),
    placement: 'bottomRight',
    target: () => findVisibleTarget('[data-tour="songs-actions"]'),
    prevButtonProps: { children: '上一步' },
    nextButtonProps: { children: '下一步' }
  },
  {
    title: '③ 快速搜索与筛选歌单',
    description: () =>
      h('div', { class: 'space-y-1.5 text-[13px] leading-relaxed' }, [
        h('p', { class: 'm-0' }, '在这里按歌名、歌手、语种、曲风或「待完善」即时筛选歌曲，不用等加载。'),
        h(
          'p',
          { class: 'm-0 text-xs a-color-text-secondary' },
          '小提示：删除歌曲只是移入回收站，打开「显示已删除」就能一键恢复，不用担心误删。'
        )
      ]),
    placement: 'top',
    target: () => findVisibleTarget('[data-tour="songs-table"]'),
    prevButtonProps: { children: '上一步' },
    nextButtonProps: { children: '下一步' }
  },
  {
    title: '④ 最重要的一步：点击发布！',
    description: () =>
      h('div', { class: 'space-y-1.5 text-[13px] leading-relaxed' }, [
        h('p', { class: 'm-0' }, '只要你有未同步的改动，这里会亮起「待发布」提示。'),
        h(
          'p',
          { class: 'm-0 text-xs a-color-text-secondary' },
          '编辑完记得点击「发布更新」才会推送到观众端！每次发布前系统都会自动存一份备份，安心大胆改。'
        )
      ]),
    placement: 'bottomRight',
    target: () => findVisibleTarget('[data-tour="header-publish"]'),
    prevButtonProps: { children: '上一步' },
    nextButtonProps: { children: '下一步' }
  },
  {
    title: '⑤ 系统公告与随时重看引导',
    description: () =>
      h('div', { class: 'space-y-1.5 text-[13px] leading-relaxed' }, [
        h('p', { class: 'm-0' }, '铃铛图标会提醒管理员发布的新功能通知；问号图标可以随时重新播放这份新手引导。'),
        h('p', { class: 'm-0 text-xs a-color-text-secondary' }, '现在就试试维护你的歌单吧，祝直播顺利！')
      ]),
    placement: 'bottomRight',
    target: () => findVisibleTarget('[data-tour="header-help"]'),
    prevButtonProps: { children: '上一步' },
    nextButtonProps: { children: '我知道了，开始使用' }
  }
])

function clearAutoTimer() {
  if (autoStartTimer !== null) {
    clearTimeout(autoStartTimer)
    autoStartTimer = null
  }
}

async function start(force = false) {
  if (!isStreamerUser.value) return
  if (!force && auth.account && hasCompletedTour(auth.account.uid)) return

  clearAutoTimer()

  // 确保落到主播自己的歌曲管理页，这样所有页面内锚点都能准确高亮
  if (ownStreamerId.value && route.name !== 'streamer-songs') {
    await router.push(`/streamers/${ownStreamerId.value}/songs`)
  }

  await nextTick()
  // 稍等路由过渡动画完成再打开引导，避免锚点位置偏移
  autoStartTimer = setTimeout(() => {
    pendingAutoStart.value = false
    current.value = 0
    open.value = true
  }, 360)
}

function handleFinishOrClose() {
  open.value = false
  pendingAutoStart.value = false
  markTourCompleted()
}

watch(
  [open, pendingAutoStart],
  ([isOpen, isPending]) => {
    emit('activeChange', isOpen || isPending)
  },
  { immediate: true }
)

watch(
  [isStreamerUser, () => auth.account?.uid, () => route.name],
  ([eligible, uid, name]) => {
    if (!eligible || !uid) {
      clearAutoTimer()
      pendingAutoStart.value = false
      open.value = false
      return
    }
    if (name === 'streamer-songs' && !hasCompletedTour(uid) && !open.value && !pendingAutoStart.value) {
      pendingAutoStart.value = true
      clearAutoTimer()
      autoStartTimer = setTimeout(() => {
        pendingAutoStart.value = false
        if (isStreamerUser.value && !hasCompletedTour(uid)) {
          current.value = 0
          open.value = true
        }
      }, 650)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearAutoTimer()
})

defineExpose({ start })
</script>

<template>
  <ATour
    v-if="isStreamerUser"
    v-model:open="open"
    v-model:current="current"
    :steps="steps"
    :zIndex="1080"
    @close="handleFinishOrClose"
    @finish="handleFinishOrClose"
  />
</template>
