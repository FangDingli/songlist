# ATable 布局、内部滚动与虚拟滚动规范

> 整理自实战踩坑与 `@v-c/table` / `antdv-next` 实测结论，适用于 `apps/admin` 中所有表格页面。

## 一、核心原则

1. **表格滚动发生在 `ATable` 内部，而不是整页滚动**：
   - 列表页通过 `useAutoHeightATable` 动态测量表格容器可用高度，向 `ATable` 传入数字 `scroll.y`，避免用户翻页或查看底栏时滚遍整页。
2. **每一列都必须显式声明 `width`**：
   - 传入 `scroll.y`（或开启 `virtual`）后，表格进入 `table-layout: fixed` 语义；未写 `width` 的列在窗口变窄时会被压缩为 `0px` 导致整列消失。
3. **末列「操作」固定在右侧**：
   - 最后一列写 `fixed: 'end'` 且必须带明确 `width`。
4. **严禁使用 `scroll: { x: true }`**：
   - `x: true` 会令所有列 `width` 声明失效。

## 二、常规分页表 vs 虚拟滚动表（`virtual`）

| 场景 | `scroll` 写法 | 说明 |
| --- | --- | --- |
| 常规分页表（数据量较小，如账号、审计日志） | `:scroll="{ y: scrollY }"`（不给 `x`） | 宽屏下等比拉满容器无横滚，缩窗后自动横滚且 `fixed: 'end'` 照常生效 |
| 虚拟滚动表（全量前端筛选，如歌曲管理页） | `virtual :scroll="{ x: scrollX, y: scrollY }" :pagination="false"` | Antdv-Next `virtual` **强制要求 `scroll.x` 与 `scroll.y` 均为 `number`**；用 `Math.max(containerWidth, colTotalWidth)` 计算 `scrollX`，兼顾宽屏铺满与窄屏横滚 |

## 三、虚拟滚动下的严格单行约束

开启 `virtual` 后，虚拟列表依赖稳定行高计算滚动偏移量，因此**每一行严禁换行**：

1. 长文本列（歌名、歌手、备注、付费标记等）：
   - 列定义写 `ellipsis: { showTitle: false }`（关闭丑陋的浏览器原生 `title`）；
   - `#bodyCell` 中用 `<ATooltip placement="topLeft" :title="..."><span class="ellipsis-text">...</span></ATooltip>`。
   - 全局类 `.ellipsis-text` 定义在 `apps/admin/src/styles/theme.css`（`display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom;`）。
2. 标签组列（如曲风标签）：
   - **禁止**在列上放任标签换行；容器加 `flex flex-nowrap items-center gap-1 overflow-hidden`，最多展示前 2 个标签，超出部分折叠为 `+N` 并用 `<ATooltip>` 展示全量标签。
3. 操作列：
   - 按钮统一 `size="small"` + `whitespace-nowrap`，避免窄屏折行撑高行高。
