<script setup lang="ts">
import {
  CloudDownloadOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SyncOutlined
} from '@antdv-next/icons'
import { App } from 'antdv-next'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import EmptyState from './EmptyState.vue'
import RelativeTime from './RelativeTime.vue'

const DEFAULT_2SOME_ACTION = '78614605db2f148df9c8a95462058ea4345b734082'

export interface ImportSourceItem {
  id: number
  streamerId: string
  type: 'starlwr' | '2some'
  label: string
  config: { host?: string; uid?: string; slug?: string; nextActionId?: string }
  lastSyncAt: string | null
  lastStatus: 'ok' | 'error' | null
  lastError: string | null
  enabled: boolean
  createdAt: string
  updatedAt: string
}

const props = defineProps<{
  streamerId: string
  mode: 'append' | 'replace'
}>()

const emit = defineEmits<{
  batchCreated: [batchId: number]
}>()

const { message } = App.useApp()

const loading = ref(false)
const sources = ref<ImportSourceItem[]>([])
const syncingId = ref<number | null>(null)

const modalOpen = ref(false)
const saving = ref(false)
const editingId = ref<number | null>(null)
const form = reactive({
  type: 'starlwr' as 'starlwr' | '2some',
  label: 'songlist.cc',
  host: '',
  uid: '',
  slug: '',
  nextActionId: DEFAULT_2SOME_ACTION,
  enabled: true
})

const hasStarlwr = computed(() => sources.value.some(s => s.type === 'starlwr'))
const hasTwosome = computed(() => sources.value.some(s => s.type === '2some'))
const canAddMore = computed(() => !hasStarlwr.value || !hasTwosome.value)

async function fetchSources() {
  if (!props.streamerId) return
  loading.value = true
  try {
    const res = await unwrap(eden.api.streamers({ id: props.streamerId }).sources.get())
    sources.value = res.items as ImportSourceItem[]
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载外部导入来源失败')
  } finally {
    loading.value = false
  }
}

function openCreate(defaultType?: 'starlwr' | '2some') {
  editingId.value = null
  const nextType = defaultType ?? (hasStarlwr.value ? '2some' : 'starlwr')
  form.type = nextType
  form.label = nextType === 'starlwr' ? 'songlist.cc' : '2some.ren'
  form.host = ''
  form.uid = ''
  form.slug = ''
  form.nextActionId = DEFAULT_2SOME_ACTION
  form.enabled = true
  modalOpen.value = true
}

function openEdit(item: ImportSourceItem) {
  editingId.value = item.id
  form.type = item.type
  form.label = item.label
  form.host = item.config.host ?? ''
  form.uid = item.config.uid ?? ''
  form.slug = item.config.slug ?? ''
  form.nextActionId = item.config.nextActionId ?? DEFAULT_2SOME_ACTION
  form.enabled = item.enabled
  modalOpen.value = true
}

function onTypeChange(val: unknown) {
  const next = val === '2some' ? '2some' : 'starlwr'
  form.type = next
  if (!editingId.value) {
    form.label = next === 'starlwr' ? 'songlist.cc' : '2some.ren'
  }
}

async function handleSave() {
  const label = form.label.trim()
  if (!label) {
    message.warning('请输入来源名称')
    return
  }

  saving.value = true
  try {
    if (editingId.value) {
      const config =
        form.type === 'starlwr'
          ? { host: form.host.trim(), uid: form.uid.trim() }
          : { slug: form.slug.trim(), nextActionId: form.nextActionId.trim() }
      await unwrap(
        eden.api.streamers({ id: props.streamerId }).sources({ sourceId: String(editingId.value) }).patch({
          label,
          config,
          enabled: form.enabled
        })
      )
      message.success('外部来源配置已更新')
    } else if (form.type === 'starlwr') {
      await unwrap(
        eden.api.streamers({ id: props.streamerId }).sources.post({
          type: 'starlwr',
          label,
          config: { host: form.host.trim(), uid: form.uid.trim() },
          enabled: form.enabled
        })
      )
      message.success('已添加 songlist.cc / starlwr 来源')
    } else {
      await unwrap(
        eden.api.streamers({ id: props.streamerId }).sources.post({
          type: '2some',
          label,
          config: { slug: form.slug.trim(), nextActionId: form.nextActionId.trim() || DEFAULT_2SOME_ACTION },
          enabled: form.enabled
        })
      )
      message.success('已添加 2some.ren 来源')
    }
    modalOpen.value = false
    await fetchSources()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存来源配置失败')
  } finally {
    saving.value = false
  }
}

async function handleDelete(item: ImportSourceItem) {
  try {
    await unwrap(
      eden.api.streamers({ id: props.streamerId }).sources({ sourceId: String(item.id) }).delete()
    )
    message.success(`已删除来源「${item.label}」`)
    await fetchSources()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '删除来源失败')
  }
}

async function handleSync(item: ImportSourceItem) {
  syncingId.value = item.id
  try {
    const res = await unwrap(
      eden.api.streamers({ id: props.streamerId }).imports.source.post({
        sourceType: item.type,
        sourceId: item.id,
        mode: props.mode,
        syncConfig: false
      })
    )
    message.success(`已抓取 ${res.summary.total} 首歌曲，请核对下方差异预览`)
    await fetchSources()
    emit('batchCreated', res.batchId)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '同步抓取失败')
    await fetchSources().catch(() => {})
  } finally {
    syncingId.value = null
  }
}

watch(
  () => props.streamerId,
  () => {
    fetchSources()
  }
)

onMounted(() => {
  fetchSources()
})
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="text-xs a-color-text-secondary">
        支持配置 <code>songlist.cc / starlwr</code> 与 <code>2some.ren</code> 外部歌单，抓取后进入预览确认，不直接覆写。
      </div>
      <ASpace :size="8">
        <AButton size="small" :loading="loading" @click="fetchSources">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
        <AButton v-if="canAddMore" size="small" type="primary" @click="openCreate()">
          <template #icon><PlusOutlined /></template>
          添加外部来源
        </AButton>
      </ASpace>
    </div>

    <ASpin :spinning="loading">
      <EmptyState
        v-if="!loading && sources.length === 0"
        title="暂未配置外部歌单来源"
        description="添加 songlist.cc（starlwr）或 2some.ren 配置后，可直接拉取线上歌单进入差异预览。"
      >
        <ASpace>
          <AButton size="small" @click="openCreate('starlwr')">添加 songlist.cc</AButton>
          <AButton size="small" @click="openCreate('2some')">添加 2some.ren</AButton>
        </ASpace>
      </EmptyState>

      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          v-for="item in sources"
          :key="item.id"
          class="p-4 rounded-lg border a-border-border-secondary a-bg-container flex flex-col justify-between gap-3"
        >
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-600 text-sm a-color-text truncate">{{ item.label }}</span>
                <ATag :color="item.type === 'starlwr' ? 'blue' : 'cyan'" class="m-0!">
                  {{ item.type === 'starlwr' ? 'songlist.cc' : '2some' }}
                </ATag>
                <ATag v-if="!item.enabled" class="m-0!">已停用</ATag>
                <ATag v-else-if="item.lastStatus === 'ok'" color="success" class="m-0!">正常</ATag>
                <ATag v-else-if="item.lastStatus === 'error'" color="error" class="m-0!">上次异常</ATag>
              </div>
            </div>

            <div class="text-xs a-color-text-secondary space-y-1 font-mono break-all">
              <template v-if="item.type === 'starlwr'">
                <div>Host：{{ item.config.host }}</div>
                <div>UID：{{ item.config.uid }}</div>
              </template>
              <template v-else>
                <div>Slug：{{ item.config.slug }}</div>
                <div class="truncate" :title="item.config.nextActionId">
                  Next-Action：{{ item.config.nextActionId }}
                </div>
              </template>
            </div>

            <div v-if="item.lastSyncAt" class="text-xs a-color-text-tertiary">
              上次成功同步：<RelativeTime :datetime="item.lastSyncAt" />
            </div>

            <AAlert
              v-if="item.lastStatus === 'error' && item.lastError"
              type="error"
              showIcon
              :title="item.lastError"
              class="text-xs"
            />
          </div>

          <div class="flex items-center justify-between gap-2 pt-2.5 border-t a-border-border-secondary">
            <ASpace :size="6">
              <AButton size="small" type="text" @click="openEdit(item)">
                <template #icon><EditOutlined /></template>
                编辑
              </AButton>
              <APopconfirm
                :title="`确认删除来源「${item.label}」？（历史导入记录将保留）`"
                okText="删除"
                cancelText="取消"
                @confirm="handleDelete(item)"
              >
                <AButton size="small" type="text" danger>
                  <template #icon><DeleteOutlined /></template>
                  删除
                </AButton>
              </APopconfirm>
            </ASpace>

            <AButton
              type="primary"
              size="small"
              :disabled="!item.enabled || (syncingId !== null && syncingId !== item.id)"
              :loading="syncingId === item.id"
              @click="handleSync(item)"
            >
              <template #icon>
                <SyncOutlined v-if="syncingId === item.id" spin />
                <CloudDownloadOutlined v-else />
              </template>
              拉取并预览
            </AButton>
          </div>
        </div>
      </div>
    </ASpin>

    <AModal
      v-model:open="modalOpen"
      :title="editingId ? '编辑外部来源配置' : '添加外部歌单来源'"
      okText="保存"
      cancelText="取消"
      :confirmLoading="saving"
      @ok="handleSave"
    >
      <AForm layout="vertical" class="pt-1">
        <AFormItem label="来源类型" required>
          <ARadioGroup :value="form.type" :disabled="Boolean(editingId)" @change="e => onTypeChange(e.target.value)">
            <ARadio value="starlwr" :disabled="!editingId && hasStarlwr">songlist.cc / starlwr</ARadio>
            <ARadio value="2some" :disabled="!editingId && hasTwosome">2some.ren</ARadio>
          </ARadioGroup>
        </AFormItem>

        <AFormItem label="显示名称" required>
          <AInput v-model:value="form.label" placeholder="如 songlist.cc 或 2some" :maxlength="64" />
        </AFormItem>

        <template v-if="form.type === 'starlwr'">
          <AFormItem label="站点域名（host）" required extra="仅允许 *.songlist.cc、*.starlwr.com 或 bot.starlwr.com，不要带 https:// 或路径">
            <AInput v-model:value="form.host" placeholder="如 xyb.songlist.cc" :maxlength="128" />
          </AFormItem>
          <AFormItem label="对方站点 UID" required>
            <AInput v-model:value="form.uid" inputMode="numeric" placeholder="纯数字 B 站 UID" :maxlength="20" />
          </AFormItem>
        </template>

        <template v-else>
          <AFormItem label="2some 主播标识（slug）" required extra="取自 https://2some.ren/<slug>/songs 中的路径段">
            <AInput v-model:value="form.slug" placeholder="如 moling" :maxlength="32" />
          </AFormItem>
          <AFormItem
            label="Next-Action ID"
            required
            extra="2some.ren 翻页接口的 Server Action 标识，若上游改版导致拉取失败可在此直接更新"
          >
            <AInput v-model:value="form.nextActionId" placeholder="42 位十六进制 Action ID" :maxlength="128" />
          </AFormItem>
        </template>

        <AFormItem label="启用状态" class="mb-0">
          <ASwitch :checked="form.enabled" @change="(v: unknown) => (form.enabled = Boolean(v))" />
        </AFormItem>
      </AForm>
    </AModal>
  </div>
</template>
