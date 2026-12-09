<script setup lang="ts">
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudDownloadOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  ReloadOutlined,
  SyncOutlined
} from '@antdv-next/icons'
import { formatExternalSourceUrl, parseExternalSonglistUrl, type ExternalSonglistType } from '@songlist/shared'
import { App } from 'antdv-next'
import { computed, onMounted, ref, watch } from 'vue'
import { ApiError, eden, unwrap } from '../api/client'
import RelativeTime from './RelativeTime.vue'

export interface ImportSourceItem {
  id: number
  streamerId: string
  type: ExternalSonglistType
  label: string
  config: { host?: string; uid?: string; slug?: string; nextActionId?: string }
  lastSyncAt: string | null
  lastStatus: 'ok' | 'error' | null
  lastError: string | null
  enabled: boolean
  createdAt: string
  updatedAt: string
}

const SUPPORTED_PLATFORMS = [
  {
    name: 'songlist.cc / starlwr.com',
    color: 'blue',
    examples: [
      'https://shio.songlist.cc/',
      'https://shiro.starlwr.com/',
      'https://bot.starlwr.com/songlist?uid=514442152'
    ]
  },
  {
    name: '2some.ren',
    color: 'cyan',
    examples: ['https://2some.ren/你的标识/songs']
  },
  {
    name: 'suki.live',
    color: 'purple',
    examples: ['https://xitang.suki.live/']
  }
] as const

const PLATFORM_META: Record<ExternalSonglistType, { label: string; color: string }> = {
  starlwr: { label: 'songlist.cc', color: 'blue' },
  '2some': { label: '2some.ren', color: 'cyan' },
  suki: { label: 'suki.live', color: 'purple' }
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

const urlInput = ref('')
const importingUrl = ref(false)
const showAdvanced2some = ref(false)
const customNextActionId = ref('')

const trimmedUrl = computed(() => urlInput.value.trim())
const parsedUrl = computed(() => (trimmedUrl.value ? parseExternalSonglistUrl(trimmedUrl.value) : null))
const inputStatus = computed<'error' | ''>(() => (parsedUrl.value && !parsedUrl.value.ok ? 'error' : ''))

async function fetchSources() {
  if (!props.streamerId) return
  loading.value = true
  try {
    const res = await unwrap(eden.api.streamers({ id: props.streamerId }).sources.get())
    sources.value = res.items as ImportSourceItem[]
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载已保存的外部歌单失败')
  } finally {
    loading.value = false
  }
}

async function handleImportByUrl() {
  if (!trimmedUrl.value) {
    message.warning('请先粘贴你要导入的歌单网址')
    return
  }
  if (!parsedUrl.value || !parsedUrl.value.ok) {
    message.error(parsedUrl.value?.reason ?? '歌单网址格式不正确')
    return
  }

  importingUrl.value = true
  try {
    const res = await unwrap(
      eden.api.streamers({ id: props.streamerId }).imports.url.post({
        url: trimmedUrl.value,
        mode: props.mode,
        ...(parsedUrl.value.type === '2some' && customNextActionId.value.trim()
          ? { nextActionId: customNextActionId.value.trim() }
          : {})
      })
    )
    message.success(`已拉取 ${res.summary.total} 首歌曲，请核对下方结果`)
    await fetchSources()
    emit('batchCreated', res.batchId)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '拉取外部歌单失败，请检查网址后重试')
    await fetchSources().catch(() => {})
  } finally {
    importingUrl.value = false
  }
}

async function handleSyncSaved(item: ImportSourceItem) {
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
    message.success(`已拉取 ${res.summary.total} 首歌曲，请核对下方结果`)
    await fetchSources()
    emit('batchCreated', res.batchId)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '拉取歌单失败，请稍后重试')
    await fetchSources().catch(() => {})
  } finally {
    syncingId.value = null
  }
}

function handleFillFromSaved(item: ImportSourceItem) {
  const url = formatExternalSourceUrl(item.type, item.config)
  if (url) {
    urlInput.value = url
  }
  if (item.type === '2some' && item.config.nextActionId) {
    customNextActionId.value = item.config.nextActionId
  }
}

async function handleDelete(item: ImportSourceItem) {
  try {
    await unwrap(
      eden.api
        .streamers({ id: props.streamerId })
        .sources({ sourceId: String(item.id) })
        .delete()
    )
    message.success('已移除该外部歌单记录')
    await fetchSources()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '移除失败')
  }
}

watch(
  () => props.streamerId,
  () => {
    urlInput.value = ''
    customNextActionId.value = ''
    showAdvanced2some.value = false
    fetchSources()
  }
)

onMounted(() => {
  fetchSources()
})
</script>

<template>
  <div class="space-y-4">
    <!-- 支持的外部歌单说明 -->
    <div class="rounded-[6px] border a-border-border-secondary a-bg-fill-quaternary p-4 space-y-2.5">
      <div class="text-sm font-600 a-color-text">本系统支持从以下外部歌单导入，无需重新编辑：</div>
      <div class="space-y-2 text-xs">
        <div
          v-for="platform in SUPPORTED_PLATFORMS"
          :key="platform.name"
          class="flex flex-wrap items-center gap-x-2 gap-y-1.5"
        >
          <ATag :color="platform.color" class="m-0! shrink-0">{{ platform.name }}</ATag>
          <div class="flex flex-wrap items-center gap-1.5">
            <code
              v-for="example in platform.examples"
              :key="example"
              class="px-1.5 py-0.5 rounded a-bg-container border a-border-border-secondary a-color-text-secondary"
            >
              {{ example }}
            </code>
          </div>
        </div>
      </div>
    </div>

    <!-- 直接粘贴歌单地址 -->
    <div class="space-y-2">
      <div class="text-xs font-600 a-color-text-secondary">直接粘贴你之前使用的歌单网址</div>
      <div class="flex flex-col sm:flex-row gap-2">
        <AInput
          v-model:value="urlInput"
          size="large"
          :status="inputStatus"
          placeholder="粘贴完整歌单网址，例如 https://shio.songlist.cc/ 或 https://xitang.suki.live/"
          @pressEnter="handleImportByUrl"
        >
          <template #prefix>
            <LinkOutlined class="a-color-text-tertiary" />
          </template>
        </AInput>
        <AButton
          type="primary"
          size="large"
          class="shrink-0"
          :disabled="!parsedUrl || !parsedUrl.ok || syncingId !== null"
          :loading="importingUrl"
          @click="handleImportByUrl"
        >
          <template #icon><CloudDownloadOutlined /></template>
          拉取并核对
        </AButton>
      </div>

      <!-- 实时校验反馈 -->
      <div v-if="!parsedUrl" class="text-xs a-color-text-tertiary">
        直接从浏览器地址栏复制整个网址粘贴进来即可，系统会自动识别平台并校验；拉取后会先进入核对预览，不会直接改动现有歌单。
      </div>
      <div v-else-if="parsedUrl.ok" class="flex items-center gap-1.5 text-xs a-color-success">
        <CheckCircleOutlined class="shrink-0" />
        <span>{{ parsedUrl.summary }}</span>
      </div>
      <div v-else class="flex items-start gap-1.5 text-xs a-color-error">
        <CloseCircleOutlined class="shrink-0 mt-0.5" />
        <span>{{ parsedUrl.reason }}</span>
      </div>

      <!-- 2some 高级参数（仅识别到 2some.ren 时按需展开） -->
      <div v-if="parsedUrl && parsedUrl.ok && parsedUrl.type === '2some'" class="pt-1">
        <AButton size="small" type="link" class="px-0! text-xs" @click="showAdvanced2some = !showAdvanced2some">
          {{ showAdvanced2some ? '收起高级参数' : '展开 2some 高级参数（一般无需修改）' }}
        </AButton>
        <div v-if="showAdvanced2some" class="mt-2 max-w-md space-y-1">
          <div class="text-xs a-color-text-secondary">接口校验码（Next-Action）</div>
          <AInput
            v-model:value="customNextActionId"
            size="small"
            placeholder="留空则自动使用内置默认值"
            :maxlength="128"
          />
          <div class="text-[11px] a-color-text-tertiary">
            默认已内置有效参数，仅当 2some.ren 网站改版导致拉取失败时再按需填写。
          </div>
        </div>
      </div>
    </div>

    <!-- 最近使用过的外部歌单（方便一键再次拉取） -->
    <div v-if="sources.length > 0" class="pt-4 border-t a-border-border-secondary space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-600 a-color-text-secondary">已记住的外部歌单（可直接再次拉取）</span>
        <AButton size="small" type="text" :loading="loading" @click="fetchSources">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
      </div>

      <ASpin :spinning="loading">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            v-for="item in sources"
            :key="item.id"
            class="p-3.5 rounded-[6px] border a-border-border-secondary a-bg-container flex flex-col justify-between gap-2.5"
          >
            <div class="space-y-1.5">
              <div class="flex items-center gap-2 flex-wrap">
                <ATag :color="PLATFORM_META[item.type]?.color ?? 'default'" class="m-0!">
                  {{ PLATFORM_META[item.type]?.label ?? item.label }}
                </ATag>
                <ATag v-if="item.lastStatus === 'ok'" color="success" class="m-0!">上次拉取成功</ATag>
                <ATag v-else-if="item.lastStatus === 'error'" color="error" class="m-0!">上次拉取失败</ATag>
              </div>

              <div class="text-xs a-color-text break-all">
                <code>{{ formatExternalSourceUrl(item.type, item.config) }}</code>
              </div>

              <div v-if="item.lastSyncAt" class="text-[11px] a-color-text-tertiary">
                上次拉取：
                <RelativeTime :datetime="item.lastSyncAt" />
              </div>

              <AAlert
                v-if="item.lastStatus === 'error' && item.lastError"
                type="error"
                showIcon
                :title="item.lastError"
                class="text-xs"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t a-border-border-secondary">
              <ASpace :size="4">
                <AButton size="small" type="text" @click="handleFillFromSaved(item)">
                  <template #icon><EditOutlined /></template>
                  填入修改
                </AButton>
                <APopconfirm
                  title="确定移除这条已记住的外部歌单吗？（历史导入记录仍会保留）"
                  okText="移除"
                  cancelText="取消"
                  @confirm="handleDelete(item)"
                >
                  <AButton size="small" type="text" danger>
                    <template #icon><DeleteOutlined /></template>
                    移除
                  </AButton>
                </APopconfirm>
              </ASpace>

              <AButton
                type="primary"
                size="small"
                :disabled="importingUrl || (syncingId !== null && syncingId !== item.id)"
                :loading="syncingId === item.id"
                @click="handleSyncSaved(item)"
              >
                <template #icon>
                  <SyncOutlined v-if="syncingId === item.id" spin />
                  <CloudDownloadOutlined v-else />
                </template>
                再次拉取
              </AButton>
            </div>
          </div>
        </div>
      </ASpin>
    </div>
  </div>
</template>
