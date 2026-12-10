<script setup lang="ts">
import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  NotificationOutlined,
  PlusOutlined,
  PushpinOutlined,
  ReloadOutlined,
  RollbackOutlined,
  SendOutlined
} from '@antdv-next/icons'
import { App, type SegmentedProps, type TableColumnsType } from 'antdv-next'
import { computed, onMounted, reactive, ref } from 'vue'
import { ApiError, eden, unwrap } from '../../api/client'
import EmptyState from '../../components/EmptyState.vue'
import RelativeTime from '../../components/RelativeTime.vue'
import { useAutoHeightATable } from '../../composables/useAutoHeightATable'
import { formatDateTime } from '../../utils/format'

type AnnouncementLevel = 'info' | 'warning' | 'success'
type AnnouncementStatus = 'draft' | 'published'
type StatusFilter = 'all' | 'published' | 'draft'

interface AdminAnnouncementItem {
  id: number
  title: string
  content: string
  level: AnnouncementLevel
  pinned: boolean
  status: AnnouncementStatus
  authorUid: string | null
  readCount: number
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

const LEVEL_META: Record<AnnouncementLevel, { label: string; color: string }> = {
  info: { label: '常规通知', color: 'processing' },
  warning: { label: '重要提醒', color: 'warning' },
  success: { label: '更新上线', color: 'success' }
}

const { message } = App.useApp()
const { bindTableWrapper, scrollY } = useAutoHeightATable({ hasPagination: false })

const loading = ref(false)
const items = ref<AdminAnnouncementItem[]>([])
const statusFilter = ref<StatusFilter>('all')

const editorModal = reactive({
  open: false,
  editingId: null as number | null,
  editingStatus: 'draft' as AnnouncementStatus,
  title: '',
  content: '',
  level: 'info' as AnnouncementLevel,
  pinned: false,
  saving: false
})

const stats = computed(() => {
  const total = items.value.length
  const published = items.value.filter(i => i.status === 'published').length
  const draft = items.value.filter(i => i.status === 'draft').length
  const pinned = items.value.filter(i => i.pinned).length
  return { total, published, draft, pinned }
})

const filteredItems = computed(() => {
  if (statusFilter.value === 'all') return items.value
  return items.value.filter(i => i.status === statusFilter.value)
})

const filterOptions = computed<SegmentedProps['options']>(() => [
  { value: 'all', label: `全部 (${stats.value.total})` },
  { value: 'published', label: `已发布 (${stats.value.published})` },
  { value: 'draft', label: `草稿 (${stats.value.draft})` }
])

const levelOptions: SegmentedProps['options'] = [
  { value: 'info', label: '常规通知' },
  { value: 'warning', label: '重要提醒' },
  { value: 'success', label: '更新上线' }
]

const columns: TableColumnsType<AdminAnnouncementItem> = [
  { title: '公告标题与内容摘要', key: 'title', width: 340, ellipsis: { showTitle: false } },
  { title: '类型', key: 'level', width: 100 },
  { title: '状态', key: 'status', width: 108 },
  { title: '已读', key: 'readCount', width: 84, align: 'right' },
  { title: '发布 / 更新时间', key: 'time', width: 152 },
  { title: '操作', key: 'actions', width: 256, fixed: 'end' }
]

function handleStatusFilterChange(val: string | number) {
  if (val === 'all' || val === 'published' || val === 'draft') {
    statusFilter.value = val
  }
}

function handleLevelChange(val: string | number) {
  if (val === 'info' || val === 'warning' || val === 'success') {
    editorModal.level = val
  }
}

async function fetchAnnouncements() {
  loading.value = true
  try {
    const res = await unwrap(eden.api.admin.announcements.get({ query: { status: 'all' } }))
    items.value = res.items
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载公告列表失败')
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editorModal.editingId = null
  editorModal.editingStatus = 'draft'
  editorModal.title = ''
  editorModal.content = ''
  editorModal.level = 'info'
  editorModal.pinned = false
  editorModal.open = true
}

function openEdit(item: AdminAnnouncementItem) {
  editorModal.editingId = item.id
  editorModal.editingStatus = item.status
  editorModal.title = item.title
  editorModal.content = item.content
  editorModal.level = item.level
  editorModal.pinned = item.pinned
  editorModal.open = true
}

async function submitEditor(publishNow: boolean) {
  const title = editorModal.title.trim()
  const content = editorModal.content.trim()
  if (!title) {
    message.warning('请填写公告标题')
    return
  }
  if (!content) {
    message.warning('请填写公告内容')
    return
  }

  editorModal.saving = true
  try {
    if (editorModal.editingId === null) {
      await unwrap(
        eden.api.admin.announcements.post({
          title,
          content,
          level: editorModal.level,
          pinned: editorModal.pinned,
          publishNow
        })
      )
      message.success(publishNow ? '公告已发布，所有用户进入系统后即可看到' : '公告草稿已保存')
    } else {
      await unwrap(
        eden.api.admin.announcements({ id: String(editorModal.editingId) }).patch({
          title,
          content,
          level: editorModal.level,
          pinned: editorModal.pinned,
          ...(publishNow ? { status: 'published' as const } : {})
        })
      )
      message.success(publishNow && editorModal.editingStatus === 'draft' ? '公告已更新并发布' : '公告已更新')
    }
    editorModal.open = false
    await fetchAnnouncements()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存公告失败')
  } finally {
    editorModal.saving = false
  }
}

async function togglePublish(item: AdminAnnouncementItem) {
  const nextStatus: AnnouncementStatus = item.status === 'published' ? 'draft' : 'published'
  try {
    await unwrap(eden.api.admin.announcements({ id: String(item.id) }).patch({ status: nextStatus }))
    message.success(nextStatus === 'published' ? '公告已发布' : '公告已撤回为草稿')
    await fetchAnnouncements()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '更新状态失败')
  }
}

async function togglePin(item: AdminAnnouncementItem) {
  try {
    await unwrap(eden.api.admin.announcements({ id: String(item.id) }).patch({ pinned: !item.pinned }))
    message.success(item.pinned ? '已取消置顶' : '已设为置顶')
    await fetchAnnouncements()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '操作失败')
  }
}

async function handleDelete(item: AdminAnnouncementItem) {
  try {
    await unwrap(eden.api.admin.announcements({ id: String(item.id) }).delete())
    message.success('公告已删除')
    await fetchAnnouncements()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '删除公告失败')
  }
}

onMounted(() => {
  fetchAnnouncements()
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部标题与操作栏 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">ANNOUNCEMENTS</div>
        <h1 class="text-xl font-600 a-color-text mt-1 mb-0">系统公告</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          发布后的公告会在所有账号进入管理台时弹出提醒，并保留在顶栏「系统公告」列表中供随时回看。
        </p>
      </div>

      <ASpace wrap :size="8">
        <AButton :loading="loading" @click="fetchAnnouncements">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
        <AButton type="primary" @click="openCreate">
          <template #icon><PlusOutlined /></template>
          新建公告
        </AButton>
      </ASpace>
    </div>

    <!-- 四栏统计条 -->
    <section
      class="console-panel overflow-hidden grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x a-border-border-secondary"
    >
      <div class="px-4 py-3">
        <div class="text-xs a-color-text-tertiary">公告总数</div>
        <div class="text-xl font-600 a-color-text tabular-nums mt-0.5">{{ stats.total }}</div>
      </div>
      <div class="px-4 py-3 border-l sm:border-l-0 a-border-border-secondary">
        <div class="text-xs a-color-text-tertiary">已发布</div>
        <div class="text-xl font-600 a-color-success tabular-nums mt-0.5">{{ stats.published }}</div>
      </div>
      <div class="px-4 py-3">
        <div class="text-xs a-color-text-tertiary">草稿箱</div>
        <div
          class="text-xl font-600 tabular-nums mt-0.5"
          :class="stats.draft > 0 ? 'a-color-warning' : 'a-color-text-tertiary'"
        >
          {{ stats.draft }}
        </div>
      </div>
      <div class="px-4 py-3 border-l sm:border-l-0 a-border-border-secondary">
        <div class="text-xs a-color-text-tertiary">置顶公告</div>
        <div class="text-xl font-600 a-color-primary tabular-nums mt-0.5">{{ stats.pinned }}</div>
      </div>
    </section>

    <!-- 公告列表容器 -->
    <section class="console-panel overflow-hidden">
      <div class="px-4 py-3 border-b a-border-border-secondary flex flex-wrap items-center justify-between gap-2.5">
        <ASegmented :value="statusFilter" :options="filterOptions" @change="handleStatusFilterChange" />
        <span class="text-xs a-color-text-tertiary tabular-nums">共 {{ filteredItems.length }} 条</span>
      </div>

      <div v-if="!loading && filteredItems.length === 0">
        <EmptyState
          title="暂无公告"
          description="点击右上角「新建公告」撰写新功能通知、维护提醒或使用提示，发布后主播登录即可看到。"
        >
          <AButton type="primary" @click="openCreate">
            <template #icon><NotificationOutlined /></template>
            新建第一条公告
          </AButton>
        </EmptyState>
      </div>

      <div v-else :ref="bindTableWrapper" class="w-full">
        <ATable
          :loading="loading"
          :columns="columns"
          :dataSource="filteredItems"
          rowKey="id"
          size="middle"
          :pagination="false"
          :scroll="{ x: 1040, y: scrollY }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'title'">
              <ATooltip :title="record.content" placement="topLeft">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <ATag v-if="record.pinned" color="volcano" class="m-0! shrink-0 text-[11px]!">置顶</ATag>
                    <span class="font-600 text-sm a-color-text truncate">{{ record.title }}</span>
                  </div>
                  <div class="text-xs a-color-text-tertiary truncate mt-0.5">
                    {{ record.content.replace(/\s+/g, ' ') }}
                  </div>
                </div>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'level'">
              <ATag :color="LEVEL_META[record.level as AnnouncementLevel].color" class="m-0!">
                {{ LEVEL_META[record.level as AnnouncementLevel].label }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'status'">
              <ABadge
                :status="record.status === 'published' ? 'success' : 'default'"
                :text="record.status === 'published' ? '已发布' : '草稿'"
              />
            </template>

            <template v-else-if="column.key === 'readCount'">
              <span class="font-mono text-xs tabular-nums a-color-text-secondary">{{ record.readCount }} 人</span>
            </template>

            <template v-else-if="column.key === 'time'">
              <ATooltip :title="formatDateTime(record.publishedAt ?? record.updatedAt)">
                <span class="text-xs a-color-text-secondary whitespace-nowrap">
                  <RelativeTime :datetime="record.publishedAt ?? record.updatedAt" fallback="—" />
                </span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'actions'">
              <ASpace :size="2" class="whitespace-nowrap">
                <AButton size="small" type="text" @click="openEdit(record)">
                  <template #icon><EditOutlined /></template>
                  编辑
                </AButton>

                <APopconfirm
                  :title="
                    record.status === 'published'
                      ? '撤回后普通用户将不再看到该公告。确认撤回为草稿？'
                      : '发布后所有登录用户都将看到该公告。确认立即发布？'
                  "
                  okText="确认"
                  cancelText="取消"
                  @confirm="togglePublish(record)"
                >
                  <AButton size="small" type="text">
                    <template #icon>
                      <RollbackOutlined v-if="record.status === 'published'" />
                      <SendOutlined v-else />
                    </template>
                    {{ record.status === 'published' ? '撤回' : '发布' }}
                  </AButton>
                </APopconfirm>

                <ATooltip :title="record.pinned ? '取消置顶' : '置顶公告'">
                  <AButton size="small" type="text" @click="togglePin(record)">
                    <template #icon>
                      <PushpinOutlined :class="record.pinned ? 'a-color-primary' : ''" />
                    </template>
                  </AButton>
                </ATooltip>

                <APopconfirm
                  title="确认删除该公告？已读记录将一并清理。"
                  okText="删除"
                  okType="danger"
                  cancelText="取消"
                  @confirm="handleDelete(record)"
                >
                  <AButton size="small" type="text" danger>
                    <template #icon><DeleteOutlined /></template>
                  </AButton>
                </APopconfirm>
              </ASpace>
            </template>
          </template>
        </ATable>
      </div>
    </section>

    <!-- 新建 / 编辑公告弹窗 -->
    <AModal
      v-model:open="editorModal.open"
      :title="editorModal.editingId === null ? '新建系统公告' : '编辑系统公告'"
      :width="560"
      :footer="null"
    >
      <div class="pt-2 space-y-4">
        <AForm layout="vertical">
          <AFormItem label="公告标题" required>
            <AInput
              v-model:value="editorModal.title"
              placeholder="如：歌单系统新增 OBS 滚动歌单功能"
              :maxlength="120"
              showCount
            />
          </AFormItem>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <AFormItem label="公告类型" class="mb-2">
              <ASegmented :value="editorModal.level" :options="levelOptions" @change="handleLevelChange" />
            </AFormItem>

            <AFormItem label="置顶展示" class="mb-2">
              <div class="flex items-center gap-2 h-8">
                <ASwitch
                  :checked="editorModal.pinned"
                  @change="(val: boolean | string | number) => (editorModal.pinned = Boolean(val))"
                />
                <span class="text-xs a-color-text-secondary">置顶于公告列表最上方</span>
              </div>
            </AFormItem>
          </div>

          <AFormItem label="公告正文（支持换行分段）" required class="mb-0">
            <ATextarea
              v-model:value="editorModal.content"
              :rows="6"
              :maxlength="4000"
              showCount
              placeholder="填写面向主播的更新说明、注意事项或活动通知..."
            />
          </AFormItem>
        </AForm>

        <div class="flex items-center justify-end gap-2 pt-2 border-t a-border-border-secondary">
          <AButton @click="editorModal.open = false">取消</AButton>
          <AButton :loading="editorModal.saving" @click="submitEditor(false)">
            {{ editorModal.editingId === null ? '存为草稿' : '保存修改' }}
          </AButton>
          <AButton
            v-if="editorModal.editingId === null || editorModal.editingStatus === 'draft'"
            type="primary"
            :loading="editorModal.saving"
            @click="submitEditor(true)"
          >
            <template #icon><CheckCircleOutlined /></template>
            立即发布
          </AButton>
        </div>
      </div>
    </AModal>
  </div>
</template>
