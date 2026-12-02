<script setup lang="ts">
import {
  CopyOutlined,
  IdcardOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined
} from '@antdv-next/icons'
import { App, type TableColumnsType } from 'antdv-next'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, eden, unwrap } from '../../api/client'
import RelativeTime from '../../components/RelativeTime.vue'
import StreamerAvatar from '../../components/StreamerAvatar.vue'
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
  streamer: { id: string; title: string } | null
}

const { message } = App.useApp()
const router = useRouter()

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

const pageStats = computed(() => {
  const admins = items.value.filter(a => a.role === 'admin').length
  const pendingPwd = items.value.filter(a => a.mustChangePassword).length
  const disabled = items.value.filter(a => a.status === 'disabled').length
  return { admins, pendingPwd, disabled }
})

const columns: TableColumnsType<AccountItem> = [
  { title: '账号 / 绑定主播', key: 'streamer', width: 280 },
  { title: '角色', dataIndex: 'role', key: 'role', width: 96 },
  { title: '状态', dataIndex: 'status', key: 'status', width: 152 },
  { title: '最近登录', key: 'lastLoginAt', width: 140 },
  { title: '创建时间', key: 'createdAt', width: 120 },
  { title: '操作', key: 'actions', width: 236, fixed: 'right' }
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
        password: streamerForm.password.trim() || undefined
      })
    )
    createStreamerOpen.value = false
    streamerForm.id = ''
    streamerForm.uid = ''
    streamerForm.title = ''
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

async function handleToggleStatus(acc: AccountItem) {
  const action = acc.status === 'active' ? 'disable' : 'enable'
  try {
    await unwrap(eden.api.admin.accounts({ id: String(acc.id) }).patch({ action }))
    message.success(action === 'disable' ? '账号已禁用并吊销现有会话' : '账号已重新启用')
    await fetchAccounts()
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '操作失败')
  }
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

onMounted(() => {
  fetchAccounts()
})
</script>

<template>
  <div class="space-y-5">
    <!-- 顶部标题与操作栏 -->
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div class="console-eyebrow">ACCOUNTS & ACCESS</div>
        <h1 class="text-xl font-600 a-color-text mt-1 mb-0">账号管理</h1>
        <p class="text-xs a-color-text-secondary mt-1 mb-0">
          账号只禁用不硬删；主播可用
          <code>主播 ID</code>
          或
          <code>B 站 UID</code>
          登录，管理员支持
          <code>admin</code>
          。
        </p>
      </div>

      <a-space wrap :size="8">
        <a-button :loading="loading" @click="fetchAccounts">
          <template #icon><ReloadOutlined /></template>
          刷新
        </a-button>
        <a-button @click="createAdminOpen = true">
          <template #icon><SafetyCertificateOutlined /></template>
          新建管理员
        </a-button>
        <a-button type="primary" @click="createStreamerOpen = true">
          <template #icon><PlusOutlined /></template>
          新建主播
        </a-button>
      </a-space>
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

    <!-- 搜索与表格容器 -->
    <section class="console-panel overflow-hidden">
      <div class="px-4 py-3 border-b a-border-border-secondary flex flex-wrap items-center gap-2.5">
        <a-input
          v-model:value="keyword"
          placeholder="搜索 UID / 主播 ID / 标题"
          class="w-full sm:w-72"
          allow-clear
          @press-enter="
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
        </a-input>

        <a-button
          @click="
            () => {
              page = 1
              fetchAccounts()
            }
          "
        >
          查询
        </a-button>
      </div>

      <a-table
        :loading="loading"
        :columns="columns"
        :data-source="items"
        row-key="id"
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
        :scroll="{ x: 960 }"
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
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button
                    v-if="record.streamer"
                    type="button"
                    class="font-600 text-sm a-color-primary hover:underline cursor-pointer truncate text-left"
                    @click="router.push(`/streamers/${record.streamer.id}/songs`)"
                  >
                    {{ record.streamer.title }}
                  </button>
                  <span v-else class="font-600 text-sm a-color-text">
                    {{ record.role === 'admin' ? '系统管理员' : '未绑定主播' }}
                  </span>
                  <code v-if="record.streamer">/{{ record.streamer.id }}</code>
                </div>
                <div class="text-xs a-color-text-tertiary font-mono tabular-nums mt-0.5">UID {{ record.uid }}</div>
              </div>
            </div>
          </template>

          <template v-else-if="column.key === 'role'">
            <a-tag :color="record.role === 'admin' ? 'blue' : 'default'" class="m-0!">
              {{ record.role === 'admin' ? '管理员' : '主播' }}
            </a-tag>
          </template>

          <template v-else-if="column.key === 'status'">
            <a-space :size="6">
              <a-badge
                :status="record.status === 'active' ? 'success' : 'error'"
                :text="record.status === 'active' ? '正常' : '已禁用'"
              />
              <a-tag v-if="record.mustChangePassword" color="warning" class="m-0! text-[11px]!">待改密</a-tag>
            </a-space>
          </template>

          <template v-else-if="column.key === 'lastLoginAt'">
            <span class="text-xs a-color-text-secondary">
              <RelativeTime :datetime="record.lastLoginAt" fallback="从未登录" />
            </span>
          </template>

          <template v-else-if="column.key === 'createdAt'">
            <a-tooltip :title="formatDateTime(record.createdAt)">
              <span class="text-xs a-color-text-tertiary tabular-nums">
                {{ formatDate(record.createdAt) }}
              </span>
            </a-tooltip>
          </template>

          <template v-else-if="column.key === 'actions'">
            <a-space :size="2">
              <a-popconfirm
                title="确认重置密码？将生成新的 12 位初始密码并吊销其现有会话。"
                ok-text="确认重置"
                cancel-text="取消"
                @confirm="handleResetPassword(record)"
              >
                <a-button size="small" type="text">
                  <template #icon><KeyOutlined /></template>
                  重置密码
                </a-button>
              </a-popconfirm>

              <a-button size="small" type="text" @click="openChangeUid(record)">
                <template #icon><IdcardOutlined /></template>
                改 UID
              </a-button>

              <a-popconfirm
                :title="
                  record.status === 'active'
                    ? '禁用后该账号将无法登录，已发布页面不受影响。确认禁用？'
                    : '确认重新启用该账号？'
                "
                ok-text="确认"
                cancel-text="取消"
                @confirm="handleToggleStatus(record)"
              >
                <a-button
                  size="small"
                  type="text"
                  :danger="record.status === 'active'"
                  :disabled="record.id === auth.account?.id"
                >
                  {{ record.status === 'active' ? '禁用' : '启用' }}
                </a-button>
              </a-popconfirm>
            </a-space>
          </template>
        </template>
      </a-table>
    </section>

    <!-- 新建主播 -->
    <a-modal
      v-model:open="createStreamerOpen"
      title="新建主播（开通账号与专属歌单）"
      ok-text="确认开通"
      cancel-text="取消"
      :confirm-loading="creatingStreamer"
      :width="480"
      @ok="handleCreateStreamer"
    >
      <div class="pt-2 space-y-4">
        <a-alert
          type="info"
          show-icon
          title="请先核对主播身份与 B 站 UID 归属；开通后把初始密码告知主播，首次登录将强制改密。"
        />
        <a-form layout="vertical">
          <a-form-item label="主播 ID（URL 路径段，小写字母 / 数字 / 连字符）" required>
            <a-input v-model:value="streamerForm.id" placeholder="如 shio、bing（中文请后续配置为别名）" />
          </a-form-item>
          <a-form-item label="B 站 UID（登录标识与头像同步源）" required>
            <a-input v-model:value="streamerForm.uid" inputmode="numeric" placeholder="纯数字 UID" />
          </a-form-item>
          <a-form-item label="歌单标题" required>
            <a-input v-model:value="streamerForm.title" placeholder="如：某某的歌单" />
          </a-form-item>
          <a-form-item label="初始密码（可选，留空自动生成 12 位随机密码）" class="mb-0">
            <a-input-password v-model:value="streamerForm.password" placeholder="留空自动生成强密码" />
          </a-form-item>
        </a-form>
      </div>
    </a-modal>

    <!-- 新建管理员 -->
    <a-modal
      v-model:open="createAdminOpen"
      title="新建管理员账号"
      ok-text="确认创建"
      cancel-text="取消"
      :confirm-loading="creatingAdmin"
      :width="420"
      @ok="handleCreateAdmin"
    >
      <a-form layout="vertical" class="pt-2">
        <a-form-item label="B 站 UID" required>
          <a-input v-model:value="adminForm.uid" inputmode="numeric" placeholder="纯数字 UID" />
        </a-form-item>
        <a-form-item label="初始密码（可选，留空自动生成 12 位随机密码）" class="mb-0">
          <a-input-password v-model:value="adminForm.password" placeholder="留空自动生成" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 修改 UID -->
    <a-modal
      v-model:open="changeUidModal.open"
      title="修改账号 B 站 UID"
      ok-text="保存"
      cancel-text="取消"
      :confirm-loading="changeUidModal.saving"
      :width="400"
      @ok="handleChangeUid"
    >
      <a-form layout="vertical" class="pt-2">
        <a-form-item label="新 B 站 UID" required class="mb-0">
          <a-input v-model:value="changeUidModal.uid" inputmode="numeric" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 一次性初始密码凭证弹窗 -->
    <a-modal v-model:open="passwordModal.open" :title="passwordModal.title" :footer="null" :width="460">
      <div class="pt-2 space-y-4">
        <a-alert
          type="warning"
          show-icon
          title="初始密码仅展示这一次，关闭后无法再次查看；如遗失请通过「重置密码」重新生成。"
        />

        <a-descriptions bordered size="small" :column="1">
          <a-descriptions-item v-if="passwordModal.loginHint" label="推荐登录账号">
            <code class="font-600">{{ passwordModal.loginHint }}</code>
          </a-descriptions-item>
          <a-descriptions-item label="B 站 UID">
            <span class="font-mono font-600 tabular-nums">{{ passwordModal.uid }}</span>
          </a-descriptions-item>
          <a-descriptions-item label="一次性初始密码">
            <code class="text-sm! font-600 a-color-primary!">{{ passwordModal.password }}</code>
          </a-descriptions-item>
        </a-descriptions>

        <div class="flex justify-end gap-2">
          <a-button
            @click="
              copyText(
                `${passwordModal.loginHint ? `登录账号: ${passwordModal.loginHint}\n` : ''}B站UID: ${passwordModal.uid}\n初始密码: ${passwordModal.password}`
              )
            "
          >
            <template #icon><CopyOutlined /></template>
            复制凭证
          </a-button>
          <a-button type="primary" @click="passwordModal.open = false">我已记录</a-button>
        </div>
      </div>
    </a-modal>
  </div>
</template>
