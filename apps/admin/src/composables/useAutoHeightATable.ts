import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

export interface AutoHeightTableOptions {
  /** 表格下方留白（包含页面底部 padding 与卡片边框），默认 24px */
  bottomGap?: number
  /** 最小可用表体高度，防止矮屏被压扁，默认 260px */
  minHeight?: number
  /** 是否包含底部分页条高度测算（虚拟滚动无分页时设为 false） */
  hasPagination?: boolean
}

/**
 * 动态测量 ATable 容器可用宽度与视口剩余高度，使滚动发生在 ATable 内部而非整页滚动。
 * 同时提供 containerWidth，便于 virtual 虚拟滚动表格按 Math.max(containerWidth, colTotalWidth) 计算 scroll.x。
 */
export function useAutoHeightATable(options: AutoHeightTableOptions = {}) {
  const { bottomGap = 24, minHeight = 260, hasPagination = true } = options

  const wrapperRef = ref<HTMLElement | null>(null)
  const scrollY = ref(420)
  const containerWidth = ref(0)

  let resizeObserver: ResizeObserver | null = null
  let mutationObserver: MutationObserver | null = null

  function measureHeight(el: HTMLElement | null): number {
    if (!el) return 0
    const style = window.getComputedStyle(el)
    const mt = Number.parseFloat(style.marginTop) || 0
    const mb = Number.parseFloat(style.marginBottom) || 0
    return el.getBoundingClientRect().height + mt + mb
  }

  function recalc() {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    const rect = wrapper.getBoundingClientRect()
    if (rect.width > 0) {
      containerWidth.value = Math.floor(rect.width)
    }

    const headerEl = wrapper.querySelector<HTMLElement>('.ant-table-header, .ant-table-thead')
    const paginationEl = hasPagination ? wrapper.querySelector<HTMLElement>('.ant-pagination') : null
    const headerH = measureHeight(headerEl) || 44
    const paginationH = measureHeight(paginationEl)

    // 以视口底边为下界计算表体可用高度，不受顶部管理员提示条或筛选区折叠展开影响
    const available = window.innerHeight - rect.top - bottomGap - headerH - paginationH - 2
    scrollY.value = Math.max(minHeight, Math.floor(available))
  }

  function bindTableWrapper(el: unknown) {
    const dom = el instanceof HTMLElement ? el : null
    if (dom === wrapperRef.value) return
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()
    wrapperRef.value = dom
    if (!dom) return

    resizeObserver = new ResizeObserver(() => recalc())
    resizeObserver.observe(dom)

    mutationObserver = new MutationObserver(() => {
      nextTick(() => recalc())
    })
    mutationObserver.observe(dom, { childList: true, subtree: false })

    nextTick(() => recalc())
  }

  onMounted(() => {
    window.addEventListener('resize', recalc, { passive: true })
    nextTick(() => recalc())
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', recalc)
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()
  })

  return {
    bindTableWrapper,
    scrollY,
    containerWidth,
    recalc
  }
}
