<script setup lang="ts">
import {
  CopyOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  DownOutlined,
  IdcardOutlined,
  KeyOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  VideoCameraOutlined
} from '@antdv-next/icons'
import { App, type MenuProps, type TableColumnsType } from 'antdv-next'
import { computed, h, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../../api/client'
import RelativeTime from '../../components/RelativeTime.vue'
import StreamerAvatar from '../../components/StreamerAvatar.vue'
import { useAutoHeightATable } from '../../composables/useAutoHeightATable'
import { auth } from '../../stores/auth'
import { formatDate, formatDateTime } from '../../utils/format'

interface AccountItem {
  id: number
  uid: string
  role: 'user' | 'admin'
  status: 'active' | 'disabled'
  mustChangePassword: boolean
  lastLoginAt: string | null
  createdAt: string
  streamer: { id: string; title: string; liveroomId: string | null; publishedRev: number } | null
}

const { message } = App.useApp()
const router = useRouter()
const { bindTableWrapper, scrollY } = useAutoHeightATable({ hasPagination: true })

const loading = ref(false)
const items = ref<AccountItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const keyword = ref('')

const createStreamerOpen = ref(false)
const creatingStreamer = ref(false)
const streamerForm = reactive({
  id: '',
  uid: '',
  title: '',
  liveroomId: '',
  password: ''
})

const createAdminOpen = ref(false)
const creatingAdmin = ref(false)
const adminForm = reactive({
  uid: '',
  password: ''
})

const passwordModal = reactive({
  open: false,
  title: '',
  loginHint: '',
  uid: '',
  password: ''
})

const changeUidModal = reactive({
  open: false,
  accountId: 0,
  uid: '',
  saving: false
})

const changeLiveroomModal = reactive({
  open: false,
  accountId: 0,
  streamerLabel: '',
  liveroomId: '',
  saving: false
})

const disableModal = reactive({
  open: false,
  accountId: 0,
  label: '',
  hasPublishedStreamer: false,
  unpublish: true,
  saving: false
})

const unpublishModal = reactive({
  open: false,
  streamerId: '',
  streamerTitle: '',
  saving: false
})

const deleteStreamerModal = reactive({
  open: false,
  streamerId: '',
  streamerTitle: '',
  uid: '',
  hadPublished: false,
  confirmInput: '',
  deleting: false
})

const pageStats = computed(() => {
  const admins = items.value.filter(a => a.role === 'admin').length
  const pendingPwd = items.value.filter(a => a.mustChangePassword).length
  const disabled = items.value.filter(a => a.status === 'disabled').length
  return { admins, pendingPwd, disabled }
})

const columns: TableColumnsType<AccountItem> = [
  { title: '账号 / 绑定主播', key: 'streamer', width: 248 },
  { title: '直播间 ID', key: 'liveroomId', width: 120 },
  { title: '角色', dataIndex: 'role', key: 'role', width: 80 },
  { title: '状态', dataIndex: 'status', key: 'status', width: 184 },
  { title: '最近登录', key: 'lastLoginAt', width: 112 },
  { title: '创建时间', key: 'createdAt', width: 108 },
  { title: '操作', key: 'actions', width: 248, fixed: 'end' }
]

async function fetchAccounts() {
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.admin.accounts.get({
        query: {
          q: keyword.value.trim() || undefined,
          page: page.value,
          pageSize: pageSize.value
        }
      })
    )
    items.value = res.items
    total.value = res.total
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载账号列表失败')
  } finally {
    loading.value = false
  }
}

function showInitialPassword(title: string, uid: string, password: string, loginHint = '') {
  passwordModal.title = title
  passwordModal.uid = uid
  passwordModal.loginHint = loginHint
  passwordModal.password = password
  passwordModal.open = true
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    message.success('已复制到剪贴板')
  } catch {
    message.warning('复制失败，请手动选中复制')
  }
}

async function handleCreateStreamer() {
  creatingStreamer.value = true
  try {
    const res = await unwrap(
      eden.api.admin.streamers.post({
        id: streamerForm.id.trim().toLowerCase(),
        uid: streamerForm.uid.trim(),
        title: streamerForm.title.trim(),
        liveroomId: streamerForm.liveroomId.trim() || undefined,
        password: streamerForm.password.trim() || undefined
      })
    )
    createStreamerOpen.value = false
    streamerForm.id = ''
    streamerForm.uid = ''
    streamerForm.title = ''
    streamerForm.liveroomId = ''
    streamerForm.password = ''
    showInitialPassword(`主播「${res.streamer.title}」开通成功`, res.account.uid, res.initialPassword, res.streamer.id)
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '开通主播失败')
  } finally {
    creatingStreamer.value = false
  }
}

async function handleCreateAdmin() {
  creatingAdmin.value = true
  try {
    const res = await unwrap(
      eden.api.admin.accounts.post({
        uid: adminForm.uid.trim(),
        password: adminForm.password.trim() || undefined
      })
    )
    createAdminOpen.value = false
    adminForm.uid = ''
    adminForm.password = ''
    showInitialPassword('管理员账号创建成功', res.account.uid, res.initialPassword, 'admin')
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '创建管理员失败')
  } finally {
    creatingAdmin.value = false
  }
}

async function handleResetPassword(acc: AccountItem) {
  try {
    const res = await unwrap(eden.api.admin.accounts({ id: String(acc.id) }).patch({ action: 'reset_password' }))
    if (res && 'initialPassword' in res) {
      showInitialPassword(
        '已重置账号密码',
        acc.uid,
        res.initialPassword,
        acc.streamer?.id ?? (acc.role === 'admin' ? 'admin' : '')
      )
    }
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '重置密码失败')
  }
}

function openDisableModal(acc: AccountItem) {
  disableModal.accountId = acc.id
  disableModal.label = acc.streamer ? `${acc.streamer.title} (/${acc.streamer.id})` : `UID ${acc.uid}`
  disableModal.hasPublishedStreamer = Boolean(acc.streamer && acc.streamer.publishedRev > 0)
  disableModal.unpublish = disableModal.hasPublishedStreamer
  disableModal.open = true
}

async function handleConfirmDisable() {
  disableModal.saving = true
  try {
    await unwrap(
      eden.api.admin.accounts({ id: String(disableModal.accountId) }).patch({
        action: 'disable',
        unpublish: disableModal.hasPublishedStreamer ? disableModal.unpublish : false
      })
    )
    disableModal.open = false
    message.success(
      disableModal.hasPublishedStreamer && disableModal.unpublish
        ? '账号已禁用，观众端页面已同步下线'
        : '账号已禁用并吊销现有会话'
    )
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '禁用失败')
  } finally {
    disableModal.saving = false
  }
}

async function handleEnableAccount(acc: AccountItem) {
  try {
    await unwrap(eden.api.admin.accounts({ id: String(acc.id) }).patch({ action: 'enable' }))
    message.success('账号已重新启用')
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '启用失败')
  }
}

function openUnpublishModal(acc: AccountItem) {
  if (!acc.streamer) return
  unpublishModal.streamerId = acc.streamer.id
  unpublishModal.streamerTitle = acc.streamer.title
  unpublishModal.open = true
}

async function handleConfirmUnpublish() {
  unpublishModal.saving = true
  try {
    await unwrap(eden.api.streamers({ id: unpublishModal.streamerId }).unpublish.post())
    unpublishModal.open = false
    message.success(`「${unpublishModal.streamerTitle}」已从线上撤下，库内歌单仍保留`)
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '下线失败')
  } finally {
    unpublishModal.saving = false
  }
}

function openDeleteStreamerModal(acc: AccountItem) {
  if (!acc.streamer) return
  deleteStreamerModal.streamerId = acc.streamer.id
  deleteStreamerModal.streamerTitle = acc.streamer.title
  deleteStreamerModal.uid = acc.uid
  deleteStreamerModal.hadPublished = acc.streamer.publishedRev > 0
  deleteStreamerModal.confirmInput = ''
  deleteStreamerModal.open = true
}

async function handleConfirmDeleteStreamer() {
  if (deleteStreamerModal.confirmInput.trim() !== deleteStreamerModal.streamerId) {
    message.warning(`请输入主播 ID「${deleteStreamerModal.streamerId}」以确认删除`)
    return
  }
  deleteStreamerModal.deleting = true
  try {
    await unwrap(eden.api.admin.streamers({ id: deleteStreamerModal.streamerId }).delete())
    deleteStreamerModal.open = false
    message.success(`已永久删除主播「${deleteStreamerModal.streamerTitle}」及其账号`)
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '删除主播失败')
  } finally {
    deleteStreamerModal.deleting = false
  }
}

function buildMoreMenu(acc: AccountItem): MenuProps {
  const menuItems: NonNullable<MenuProps['items']> = [
    { key: 'change_uid', icon: () => h(IdcardOutlined), label: '修改 B 站 UID' }
  ]
  if (acc.streamer) {
    menuItems.push({ key: 'change_liveroom', icon: () => h(VideoCameraOutlined), label: '修改直播间 ID' })
    if (acc.streamer.publishedRev > 0) {
      menuItems.push({ key: 'unpublish', icon: () => h(DisconnectOutlined), label: '下线观众端页面' })
    }
    menuItems.push({ type: 'divider' })
    menuItems.push({
      key: 'delete_streamer',
      icon: () => h(DeleteOutlined),
      label: '永久删除主播',
      danger: true
    })
  }
  return { items: menuItems }
}

function handleMoreAction(acc: AccountItem, info: { key: string | number }) {
  const key = String(info.key)
  if (key === 'change_uid') openChangeUid(acc)
  else if (key === 'change_liveroom') openChangeLiveroom(acc)
  else if (key === 'unpublish') openUnpublishModal(acc)
  else if (key === 'delete_streamer') openDeleteStreamerModal(acc)
}

function openChangeUid(acc: AccountItem) {
  changeUidModal.accountId = acc.id
  changeUidModal.uid = acc.uid
  changeUidModal.open = true
}

async function handleChangeUid() {
  changeUidModal.saving = true
  try {
    await unwrap(
      eden.api.admin.accounts({ id: String(changeUidModal.accountId) }).patch({
        action: 'change_uid',
        uid: changeUidModal.uid.trim()
      })
    )
    changeUidModal.open = false
    message.success('UID 修改成功（如已绑定主播，请重新发布该主播）')
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '修改 UID 失败')
  } finally {
    changeUidModal.saving = false
  }
}

function openChangeLiveroom(acc: AccountItem) {
  if (!acc.streamer) return
  changeLiveroomModal.accountId = acc.id
  changeLiveroomModal.streamerLabel = `${acc.streamer.title} (/${acc.streamer.id})`
  changeLiveroomModal.liveroomId = acc.streamer.liveroomId ?? ''
  changeLiveroomModal.open = true
}

async function handleChangeLiveroom() {
  changeLiveroomModal.saving = true
  try {
    await unwrap(
      eden.api.admin.accounts({ id: String(changeLiveroomModal.accountId) }).patch({
        action: 'change_liveroom',
        liveroomId: changeLiveroomModal.liveroomId.trim() || null
      })
    )
    changeLiveroomModal.open = false
    message.success('直播间 ID 已更新，请记得重新发布该主播生效')
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '修改直播间 ID 失败')
  } finally {
    changeLiveroomModal.saving = false
  }
}

onMounted(() => {
  fetchAccounts()
})
</script>

<template>
  <div class="space-y-4">
    <!-- 顶部标题与操作栏 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">ACCOUNTS &amp; ACCESS</div>
        <h1 class="text-xl font-600 a-color-text mt-1 mb-0">账号管理</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          禁用账号可同步下线观众端页面；不再采用的主播可永久删除并释放 ID 与 UID；直播间 ID 仅由管理员在此维护。
        </p>
      </div>

      <ASpace wrap :size="8">
        <AButton :loading="loading" @click="fetchAccounts">
          <template #icon><ReloadOutlined /></template>
          刷新
        </AButton>
        <AButton @click="createAdminOpen = true">
          <template #icon><SafetyCertificateOutlined /></template>
          新建管理员
        </AButton>
        <AButton type="primary" @click="createStreamerOpen = true">
          <template #icon><PlusOutlined /></template>
          新建主播
        </AButton>
      </ASpace>
    </div>

    <!-- 一体化四栏统计条 -->
    <section
      class="console-panel overflow-hidden grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x a-border-border-secondary"
    >
      <div class="px-4 py-3">
        <div class="text-xs a-color-text-tertiary">账号总数</div>
        <div class="text-xl font-600 a-color-text tabular-nums mt-0.5">{{ total }}</div>
      </div>
      <div class="px-4 py-3 border-l sm:border-l-0 a-border-border-secondary">
        <div class="text-xs a-color-text-tertiary">本页管理员</div>
        <div class="text-xl font-600 a-color-primary tabular-nums mt-0.5">{{ pageStats.admins }}</div>
      </div>
      <div class="px-4 py-3">
        <div class="text-xs a-color-text-tertiary">待首次改密</div>
        <div
          class="text-xl font-600 tabular-nums mt-0.5"
          :class="pageStats.pendingPwd > 0 ? 'a-color-warning' : 'a-color-text-tertiary'"
        >
          {{ pageStats.pendingPwd }}
        </div>
      </div>
      <div class="px-4 py-3 border-l sm:border-l-0 a-border-border-secondary">
        <div class="text-xs a-color-text-tertiary">已禁用账号</div>
        <div
          class="text-xl font-600 tabular-nums mt-0.5"
          :class="pageStats.disabled > 0 ? 'a-color-error' : 'a-color-text-tertiary'"
        >
          {{ pageStats.disabled }}
        </div>
      </div>
    </section>

    <!-- 搜索与表格容器（滚动发生在 ATable 内部） -->
    <section class="console-panel overflow-hidden">
      <div class="px-4 py-3 border-b a-border-border-secondary flex flex-wrap items-center gap-2.5">
        <AInput
          v-model:value="keyword"
          placeholder="搜索 UID / 主播 ID / 标题"
          class="w-full sm:w-72"
          @pressEnter="
            () => {
              page = 1
              fetchAccounts()
            }
          "
          @change="
            () => {
              if (!keyword) {
                page = 1
                fetchAccounts()
              }
            }
          "
        >
          <template #prefix><SearchOutlined class="a-color-text-tertiary" /></template>
        </AInput>

        <AButton
          @click="
            () => {
              page = 1
              fetchAccounts()
            }
          "
        >
          查询
        </AButton>
      </div>

      <div :ref="bindTableWrapper" class="w-full">
        <ATable
          :loading="loading"
          :columns="columns"
          :dataSource="items"
          rowKey="id"
          size="middle"
          :pagination="{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (t: number) => `共 ${t} 个账号`,
            onChange: (p: number, ps: number) => {
              page = p
              pageSize = ps
              fetchAccounts()
            }
          }"
          :scroll="{ y: scrollY }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'streamer'">
              <div class="flex items-center gap-2.5 min-w-0">
                <StreamerAvatar
                  :uid="record.uid"
                  :title="record.streamer?.title || (record.role === 'admin' ? 'A' : record.uid)"
                  :size="34"
                />
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-nowrap">
                    <AButton
                      v-if="record.streamer"
                      type="link"
                      size="small"
                      class="p-0! h-auto! font-600! text-sm! truncate"
                      @click="router.push(`/streamers/${record.streamer.id}/songs`)"
                    >
                      {{ record.streamer.title }}
                    </AButton>
                    <span v-else class="font-600 text-sm a-color-text">
                      {{ record.role === 'admin' ? '系统管理员' : '未绑定主播' }}
                    </span>
                    <code v-if="record.streamer" class="shrink-0">/{{ record.streamer.id }}</code>
                  </div>
                  <div class="text-xs a-color-text-tertiary font-mono tabular-nums mt-0.5">UID {{ record.uid }}</div>
                </div>
              </div>
            </template>

            <template v-else-if="column.key === 'liveroomId'">
              <a
                v-if="record.streamer?.liveroomId"
                :href="`https://live.bilibili.com/${record.streamer.liveroomId}`"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 font-mono text-xs a-color-primary hover:underline tabular-nums"
              >
                <LinkOutlined />
                <span>{{ record.streamer.liveroomId }}</span>
              </a>
              <span v-else class="text-xs a-color-text-tertiary">—</span>
            </template>

            <template v-else-if="column.key === 'role'">
              <ATag :color="record.role === 'admin' ? 'processing' : 'default'" class="m-0!">
                {{ record.role === 'admin' ? '管理员' : '主播' }}
              </ATag>
            </template>

            <template v-else-if="column.key === 'status'">
              <ASpace :size="6" class="whitespace-nowrap">
                <ABadge
                  :status="record.status === 'active' ? 'success' : 'error'"
                  :text="record.status === 'active' ? '正常' : '已禁用'"
                />
                <ATag v-if="record.mustChangePassword" color="warning" class="m-0! text-[11px]!">待改密</ATag>
                <ATag
                  v-if="record.streamer && record.streamer.publishedRev > 0"
                  color="processing"
                  class="m-0! text-[11px]!"
                >
                  已上线
                </ATag>
              </ASpace>
            </template>

            <template v-else-if="column.key === 'lastLoginAt'">
              <span class="text-xs a-color-text-secondary whitespace-nowrap">
                <RelativeTime :datetime="record.lastLoginAt" fallback="从未登录" />
              </span>
            </template>

            <template v-else-if="column.key === 'createdAt'">
              <ATooltip :title="formatDateTime(record.createdAt)">
                <span class="text-xs a-color-text-tertiary tabular-nums whitespace-nowrap">
                  {{ formatDate(record.createdAt) }}
                </span>
              </ATooltip>
            </template>

            <template v-else-if="column.key === 'actions'">
              <ASpace :size="2" class="whitespace-nowrap">
                <APopconfirm
                  title="确认重置密码？将生成新的 12 位初始密码并吊销其现有会话。"
                  okText="确认重置"
                  cancelText="取消"
                  @confirm="handleResetPassword(record)"
                >
                  <AButton size="small" type="text">
                    <template #icon><KeyOutlined /></template>
                    重置密码
                  </AButton>
                </APopconfirm>

                <AButton
                  v-if="record.status === 'active'"
                  size="small"
                  type="text"
                  danger
                  :disabled="record.id === auth.account?.id"
                  @click="openDisableModal(record)"
                >
                  禁用
                </AButton>

                <APopconfirm
                  v-else
                  title="确认重新启用该账号？"
                  okText="确认启用"
                  cancelText="取消"
                  @confirm="handleEnableAccount(record)"
                >
                  <AButton size="small" type="text">启用</AButton>
                </APopconfirm>

                <ADropdown
                  placement="bottomRight"
                  :menu="buildMoreMenu(record)"
                  @menuClick="(info: { key: string | number }) => handleMoreAction(record, info)"
                >
                  <AButton size="small" type="text">
                    更多
                    <DownOutlined class="text-[11px]!" />
                  </AButton>
                </ADropdown>
              </ASpace>
            </template>
          </template>
        </ATable>
      </div>
    </section>

    <!-- 新建主播 -->
    <AModal
      v-model:open="createStreamerOpen"
      title="新建主播（开通账号与专属歌单）"
      okText="确认开通"
      cancelText="取消"
      :confirmLoading="creatingStreamer"
      :width="480"
      @ok="handleCreateStreamer"
    >
      <div class="pt-2 space-y-4">
        <AAlert
          type="info"
          showIcon
          title="请先核对主播身份、B 站 UID 与直播间 ID；开通后把初始密码告知主播，首次登录将强制改密。"
        />
        <AForm layout="vertical">
          <AFormItem label="主播 ID（URL 路径段，小写字母 / 数字 / 连字符）" required>
            <AInput v-model:value="streamerForm.id" placeholder="如 shio、bing" />
          </AFormItem>
          <AFormItem label="B 站 UID（登录标识与头像同步源）" required>
            <AInput v-model:value="streamerForm.uid" inputMode="numeric" placeholder="纯数字 UID" />
          </AFormItem>
          <AFormItem label="歌单标题" required>
            <AInput v-model:value="streamerForm.title" placeholder="如：某某的歌单" />
          </AFormItem>
          <AFormItem label="B 站直播间 ID（可选，仅管理员可维护）">
            <AInput
              v-model:value="streamerForm.liveroomId"
              inputMode="numeric"
              placeholder="如 32408436（留空可后续补充）"
              :maxlength="32"
            />
          </AFormItem>
          <AFormItem label="初始密码（可选，留空自动生成 12 位随机密码）" class="mb-0">
            <AInputPassword v-model:value="streamerForm.password" placeholder="留空自动生成强密码" />
          </AFormItem>
        </AForm>
      </div>
    </AModal>

    <!-- 新建管理员 -->
    <AModal
      v-model:open="createAdminOpen"
      title="新建管理员账号"
      okText="确认创建"
      cancelText="取消"
      :confirmLoading="creatingAdmin"
      :width="420"
      @ok="handleCreateAdmin"
    >
      <AForm layout="vertical" class="pt-2">
        <AFormItem label="B 站 UID" required>
          <AInput v-model:value="adminForm.uid" inputMode="numeric" placeholder="纯数字 UID" />
        </AFormItem>
        <AFormItem label="初始密码（可选，留空自动生成 12 位随机密码）" class="mb-0">
          <AInputPassword v-model:value="adminForm.password" placeholder="留空自动生成" />
        </AFormItem>
      </AForm>
    </AModal>

    <!-- 修改 UID -->
    <AModal
      v-model:open="changeUidModal.open"
      title="修改账号 B 站 UID"
      okText="保存"
      cancelText="取消"
      :confirmLoading="changeUidModal.saving"
      :width="400"
      @ok="handleChangeUid"
    >
      <AForm layout="vertical" class="pt-2">
        <AFormItem label="新 B 站 UID" required class="mb-0">
          <AInput v-model:value="changeUidModal.uid" inputMode="numeric" />
        </AFormItem>
      </AForm>
    </AModal>

    <!-- 修改直播间 ID -->
    <AModal
      v-model:open="changeLiveroomModal.open"
      title="修改主播 B 站直播间 ID"
      okText="保存"
      cancelText="取消"
      :confirmLoading="changeLiveroomModal.saving"
      :width="420"
      @ok="handleChangeLiveroom"
    >
      <div class="pt-2 space-y-3">
        <div class="text-xs a-color-text-secondary">
          目标主播：
          <strong class="a-color-text">{{ changeLiveroomModal.streamerLabel }}</strong>
        </div>
        <AForm layout="vertical">
          <AFormItem label="B 站直播间 ID（留空则清除）" class="mb-0">
            <AInput
              v-model:value="changeLiveroomModal.liveroomId"
              inputMode="numeric"
              placeholder="如 32408436"
              :maxlength="32"
            />
          </AFormItem>
        </AForm>
      </div>
    </AModal>

    <!-- 禁用账号弹窗（可选同步下线观众端页面） -->
    <AModal
      v-model:open="disableModal.open"
      title="禁用账号"
      okText="确认禁用"
      cancelText="取消"
      okType="danger"
      :confirmLoading="disableModal.saving"
      :width="440"
      @ok="handleConfirmDisable"
    >
      <div class="pt-2 space-y-3">
        <div class="text-xs a-color-text-secondary">
          目标账号：
          <strong class="a-color-text">{{ disableModal.label }}</strong>
        </div>
        <AAlert
          type="warning"
          showIcon
          title="禁用后将立即吊销该账号的所有登录会话，无法登录管理后台，且「发布全部」会自动跳过该主播。"
        />
        <ACheckbox v-if="disableModal.hasPublishedStreamer" v-model:checked="disableModal.unpublish">
          同时下线观众端页面（从首页清单与公开数据中撤下，库内歌单保留）
        </ACheckbox>
      </div>
    </AModal>

    <!-- 下线观众端页面确认弹窗 -->
    <AModal
      v-model:open="unpublishModal.open"
      title="下线主播观众端页面"
      okText="确认下线"
      cancelText="取消"
      okType="danger"
      :confirmLoading="unpublishModal.saving"
      :width="440"
      @ok="handleConfirmUnpublish"
    >
      <div class="pt-2 space-y-3">
        <div class="text-xs a-color-text-secondary">
          目标主播：
          <strong class="a-color-text">{{ unpublishModal.streamerTitle }}</strong>
          <code class="ml-1.5">/{{ unpublishModal.streamerId }}</code>
        </div>
        <AAlert
          type="info"
          showIcon
          title="下线后将从首页入驻清单及公开数据目录中撤下该主播页面；数据库内的歌曲、配置与背景图会完整保留，随时可重新发布。"
        />
      </div>
    </AModal>

    <!-- 永久删除主播及账号二次确认弹窗 -->
    <AModal
      v-model:open="deleteStreamerModal.open"
      title="永久删除主播及账号"
      okText="永久删除"
      cancelText="取消"
      okType="danger"
      :confirmLoading="deleteStreamerModal.deleting"
      :okButtonProps="{ disabled: deleteStreamerModal.confirmInput.trim() !== deleteStreamerModal.streamerId }"
      :width="480"
      @ok="handleConfirmDeleteStreamer"
    >
      <div class="pt-2 space-y-4">
        <AAlert
          type="error"
          showIcon
          title="此操作不可撤销！"
          :description="
            deleteStreamerModal.hadPublished
              ? '将同步撤下该主播已发布的观众端页面，并永久删除其登录账号、全部歌曲、备份快照、导入记录及上传背景图，释放主播 ID 与 B 站 UID。'
              : '将永久删除该主播的登录账号、全部歌曲、备份快照、导入记录及上传背景图，释放主播 ID 与 B 站 UID。'
          "
        />

        <ADescriptions bordered size="small" :column="1">
          <ADescriptionsItem label="主播名称">{{ deleteStreamerModal.streamerTitle }}</ADescriptionsItem>
          <ADescriptionsItem label="主播 ID">
            <code class="font-600">{{ deleteStreamerModal.streamerId }}</code>
          </ADescriptionsItem>
          <ADescriptionsItem label="关联 UID">
            <span class="font-mono tabular-nums">{{ deleteStreamerModal.uid }}</span>
          </ADescriptionsItem>
        </ADescriptions>

        <div>
          <p class="text-xs a-color-text mb-1.5">
            请输入主播 ID
            <code>{{ deleteStreamerModal.streamerId }}</code>
            以确认永久删除：
          </p>
          <AInput
            v-model:value="deleteStreamerModal.confirmInput"
            :placeholder="`输入 ${deleteStreamerModal.streamerId}`"
          />
        </div>
      </div>
    </AModal>

    <!-- 一次性初始密码凭证弹窗 -->
    <AModal v-model:open="passwordModal.open" :title="passwordModal.title" :footer="null" :width="460">
      <div class="pt-2 space-y-4">
        <AAlert
          type="warning"
          showIcon
          title="初始密码仅展示这一次，关闭后无法再次查看；如遗失请通过「重置密码」重新生成。"
        />

        <ADescriptions bordered size="small" :column="1">
          <ADescriptionsItem v-if="passwordModal.loginHint" label="推荐登录账号">
            <code class="font-600">{{ passwordModal.loginHint }}</code>
          </ADescriptionsItem>
          <ADescriptionsItem label="B 站 UID">
            <span class="font-mono font-600 tabular-nums">{{ passwordModal.uid }}</span>
          </ADescriptionsItem>
          <ADescriptionsItem label="一次性初始密码">
            <code class="text-sm! font-600 a-color-primary!">{{ passwordModal.password }}</code>
          </ADescriptionsItem>
        </ADescriptions>

        <div class="flex justify-end gap-2">
          <AButton
            @click="
              copyText(
                `${passwordModal.loginHint ? `登录账号: ${passwordModal.loginHint}\n` : ''}B站UID: ${passwordModal.uid}\n初始密码: ${passwordModal.password}`
              )
            "
          >
            <template #icon><CopyOutlined /></template>
            复制凭证
          </AButton>
          <AButton type="primary" @click="passwordModal.open = false">我已记录</AButton>
        </div>
      </div>
    </AModal>
  </div>
</template>
