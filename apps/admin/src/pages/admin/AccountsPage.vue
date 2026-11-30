<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { message, type TableColumnsType } from 'antdv-next'
import {
  CopyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyOutlined,
} from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../../api/client'
import { auth } from '../../stores/auth'
import { formatDateTime } from '../../utils/format'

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
  password: '',
})

const createAdminOpen = ref(false)
const creatingAdmin = ref(false)
const adminForm = reactive({
  uid: '',
  password: '',
})

const passwordModal = reactive({
  open: false,
  title: '',
  loginHint: '',
  uid: '',
  password: '',
})

const changeUidModal = reactive({
  open: false,
  accountId: 0,
  uid: '',
  saving: false,
})

const columns: TableColumnsType<AccountItem> = [
  { title: 'UID', dataIndex: 'uid', key: 'uid', width: 160 },
  { title: '角色', dataIndex: 'role', key: 'role', width: 90 },
  { title: '状态', dataIndex: 'status', key: 'status', width: 110 },
  { title: '绑定主播', key: 'streamer', width: 220 },
  { title: '最近登录', key: 'lastLoginAt', width: 170 },
  { title: '创建时间', key: 'createdAt', width: 170 },
  { title: '操作', key: 'actions', width: 240 },
]

async function fetchAccounts() {
  loading.value = true
  try {
    const res = await unwrap(
      eden.api.admin.accounts.get({
        query: {
          q: keyword.value.trim() || undefined,
          page: page.value,
          pageSize: pageSize.value,
        },
      }),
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
        password: streamerForm.password.trim() || undefined,
      }),
    )
    createStreamerOpen.value = false
    streamerForm.id = ''
    streamerForm.uid = ''
    streamerForm.title = ''
    streamerForm.password = ''
    showInitialPassword(
      `主播「${res.streamer.title}」开通成功`,
      res.account.uid,
      res.initialPassword,
      res.streamer.id,
    )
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
        password: adminForm.password.trim() || undefined,
      }),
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
    const res = await unwrap(
      eden.api.admin.accounts({ id: String(acc.id) }).patch({ action: 'reset_password' }),
    )
    if (res && 'initialPassword' in res) {
      showInitialPassword(
        `已重置账号密码`,
        acc.uid,
        res.initialPassword,
        acc.streamer?.id ?? (acc.role === 'admin' ? 'admin' : ''),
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
        uid: changeUidModal.uid.trim(),
      }),
    )
    changeUidModal.open = false
    message.success('UID 修改成功（如已绑定主播，需重新发布该主播）')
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
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-lg font-600 studio-text m-0">账号管理</h2>
        <p class="text-sm studio-text-secondary mt-0.5 mb-0">
          账号只禁用不硬删；主播可用主播 ID 或 B 站 UID 登录，管理员可用 <code>admin</code> 或 UID 登录。
        </p>
      </div>

      <a-space wrap>
        <a-input-search
          v-model:value="keyword"
          placeholder="搜索 UID / 主播 id / 标题"
          class="w-60"
          allow-clear
          @search="() => { page = 1; fetchAccounts() }"
        />
        <a-button :loading="loading" @click="fetchAccounts">
          <template #icon><ReloadOutlined /></template>
          刷新
        </a-button>
        <a-button @click="createAdminOpen = true">
          <template #icon><SafetyOutlined /></template>
          新建管理员
        </a-button>
        <a-button type="primary" @click="createStreamerOpen = true">
          <template #icon><PlusOutlined /></template>
          新建主播
        </a-button>
      </a-space>
    </div>

    <a-card :styles="{ body: { padding: '12px' } }">
      <a-table
        :loading="loading"
        :columns="columns"
        :data-source="items"
        row-key="id"
        :pagination="{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t: number) => `共 ${t} 个账号`,
          onChange: (p: number, ps: number) => { page = p; pageSize = ps; fetchAccounts() },
        }"
        :scroll="{ x: 960 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'role'">
            <a-tag :color="record.role === 'admin' ? 'blue' : 'default'">
              {{ record.role === 'admin' ? '管理员' : '主播' }}
            </a-tag>
          </template>

          <template v-else-if="column.key === 'status'">
            <a-space size="small">
              <a-tag :color="record.status === 'active' ? 'success' : 'error'">
                {{ record.status === 'active' ? '正常' : '已禁用' }}
              </a-tag>
              <a-tag v-if="record.mustChangePassword" color="warning">待改密</a-tag>
            </a-space>
          </template>

          <template v-else-if="column.key === 'streamer'">
            <a-button
              v-if="record.streamer"
              type="link"
              size="small"
              class="px-0"
              @click="router.push(`/streamers/${record.streamer.id}/songs`)"
            >
              {{ record.streamer.title }} ({{ record.streamer.id }})
            </a-button>
            <span v-else class="studio-text-muted">—</span>
          </template>

          <template v-else-if="column.key === 'lastLoginAt'">
            {{ formatDateTime(record.lastLoginAt) }}
          </template>

          <template v-else-if="column.key === 'createdAt'">
            {{ formatDateTime(record.createdAt) }}
          </template>

          <template v-else-if="column.key === 'actions'">
            <a-space size="small">
              <a-popconfirm
                title="确认重置密码？将生成新的 12 位初始密码并吊销其现有会话。"
                ok-text="确认重置"
                cancel-text="取消"
                @confirm="handleResetPassword(record)"
              >
                <a-button size="small">重置密码</a-button>
              </a-popconfirm>

              <a-button size="small" @click="openChangeUid(record)">改 UID</a-button>

              <a-popconfirm
                :title="record.status === 'active' ? '禁用后该账号将无法登录，已发布页面不受影响。确认禁用？' : '确认重新启用该账号？'"
                ok-text="确认"
                cancel-text="取消"
                @confirm="handleToggleStatus(record)"
              >
                <a-button
                  size="small"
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
    </a-card>

    <!-- 新建主播（账号 + 空歌单主播同事务） -->
    <a-modal
      v-model:open="createStreamerOpen"
      title="新建主播（开通账号与歌单）"
      ok-text="确认开通"
      cancel-text="取消"
      :confirm-loading="creatingStreamer"
      @ok="handleCreateStreamer"
    >
      <a-alert
        type="info"
        show-icon
        title="请先核对主播身份与 B 站 UID 归属；开通后请把初始密码线下告知主播，首登会强制改密。"
        class="mb-4"
      />
      <a-form layout="vertical">
        <a-form-item label="主播 ID（URL 路径段，小写字母/数字/连字符）" required>
          <a-input v-model:value="streamerForm.id" placeholder="如 shio、bing（中文请后续配置为别名）" />
        </a-form-item>
        <a-form-item label="B 站 UID（登录账号）" required>
          <a-input v-model:value="streamerForm.uid" inputmode="numeric" placeholder="纯数字 UID" />
        </a-form-item>
        <a-form-item label="歌单标题" required>
          <a-input v-model:value="streamerForm.title" placeholder="如 某某的歌单" />
        </a-form-item>
        <a-form-item label="初始密码（可选，留空自动生成 12 位随机密码）">
          <a-input-password v-model:value="streamerForm.password" placeholder="留空自动生成" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 新建管理员 -->
    <a-modal
      v-model:open="createAdminOpen"
      title="新建管理员账号"
      ok-text="确认创建"
      cancel-text="取消"
      :confirm-loading="creatingAdmin"
      @ok="handleCreateAdmin"
    >
      <a-form layout="vertical">
        <a-form-item label="B 站 UID" required>
          <a-input v-model:value="adminForm.uid" inputmode="numeric" placeholder="纯数字 UID" />
        </a-form-item>
        <a-form-item label="初始密码（可选，留空自动生成 12 位随机密码）">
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
      @ok="handleChangeUid"
    >
      <a-form layout="vertical">
        <a-form-item label="新 B 站 UID" required>
          <a-input v-model:value="changeUidModal.uid" inputmode="numeric" />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 初始密码一次性展示弹窗 -->
    <a-modal
      v-model:open="passwordModal.open"
      :title="passwordModal.title"
      :footer="null"
    >
      <div class="space-y-3 py-2">
        <a-alert
          type="warning"
          show-icon
          title="初始密码仅此一次显示，关闭弹窗后无法再次查看（忘记只能重新重置）。"
        />
        <div class="studio-subtle rounded-xl p-3.5 space-y-2 text-sm">
          <div v-if="passwordModal.loginHint" class="flex justify-between items-center">
            <span class="studio-text-secondary">推荐登录账号</span>
            <code class="font-600">{{ passwordModal.loginHint }}</code>
          </div>
          <div class="flex justify-between items-center">
            <span class="studio-text-secondary">B 站 UID（也可登录）</span>
            <strong class="font-mono studio-text">{{ passwordModal.uid }}</strong>
          </div>
          <div class="flex justify-between items-center">
            <span class="studio-text-secondary">初始密码</span>
            <code class="text-base font-600 text-[#2563EB] dark:text-[#60A5FA]">{{ passwordModal.password }}</code>
          </div>
        </div>
        <div class="flex justify-end gap-2">
          <a-button
            @click="
              copyText(
                `${passwordModal.loginHint ? `登录账号: ${passwordModal.loginHint}\n` : ''}B站UID: ${passwordModal.uid}\n初始密码: ${passwordModal.password}`,
              )
            "
          >
            <template #icon><CopyOutlined /></template>
            复制登录信息
          </a-button>
          <a-button type="primary" @click="passwordModal.open = false">我已记录</a-button>
        </div>
      </div>
    </a-modal>
  </div>
</template>
