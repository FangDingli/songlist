<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { message } from 'antdv-next'
import { deriveSeed, HEX_COLOR_RE, normalizeHexColor } from '@songlist/shared'
import { PlusOutlined, SaveOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import BackgroundUploader from '../components/BackgroundUploader.vue'

const route = useRoute()
const streamerId = computed(() => String(route.params.id ?? '').toLowerCase())

const loading = ref(false)
const saving = ref(false)
const detail = ref<StreamerDetail | null>(null)
const snapshotJson = ref('')

const form = reactive({
  title: '',
  subtitle: '',
  avatar: '',
  avatarManual: false,
  theme: '',
  themeForced: false,
  orderTemplate: '',
  liveroomId: '',
  favicon: '',
  mobileCols: 1 as 1 | 2,
  aliases: [] as string[],
})

const aliasInput = ref('')

const saveLabel = computed(() =>
  auth.account?.role === 'admin' ? '以管理员身份保存配置' : '保存配置',
)

const isFormDirty = computed(() => {
  if (!snapshotJson.value) return false
  return JSON.stringify(form) !== snapshotJson.value
})

const previewColor = computed(() => {
  const raw = form.theme.trim()
  if (!raw || !HEX_COLOR_RE.test(raw)) return '#1677FF'
  return form.themeForced ? normalizeHexColor(raw) : deriveSeed(raw)
})

function fillForm(d: StreamerDetail) {
  detail.value = d
  form.title = d.title
  form.subtitle = d.subtitle ?? ''
  form.avatar = d.avatar ?? ''
  form.avatarManual = d.avatarManual
  form.theme = d.theme ?? ''
  form.themeForced = d.themeForced
  form.orderTemplate = d.orderTemplate ?? ''
  form.liveroomId = d.liveroomId ?? ''
  form.favicon = d.favicon ?? ''
  form.mobileCols = d.mobileCols
  form.aliases = [...d.aliases]
  snapshotJson.value = JSON.stringify(form)
}

async function fetchDetail() {
  if (!streamerId.value) return
  loading.value = true
  try {
    const d = await loadStreamerDetail(streamerId.value)
    fillForm(d)
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '加载站点配置失败')
  } finally {
    loading.value = false
  }
}

function addAlias() {
  const val = aliasInput.value.trim()
  if (!val) return
  if (val.length > 32) {
    message.warning('单个别名不能超过 32 个字符')
    return
  }
  if (form.aliases.some((a) => a.toLowerCase() === val.toLowerCase())) {
    message.warning('该别名已在列表中')
    return
  }
  if (form.aliases.length >= 20) {
    message.warning('最多设置 20 个别名')
    return
  }
  form.aliases = [...form.aliases, val]
  aliasInput.value = ''
}

function removeAlias(target: string) {
  form.aliases = form.aliases.filter((a) => a !== target)
}

async function handleSave() {
  const title = form.title.trim()
  if (!title) {
    message.warning('歌单标题不能为空')
    return
  }
  if (form.theme.trim() && !HEX_COLOR_RE.test(form.theme.trim())) {
    message.warning('主题色格式必须为十六进制 hex，如 #1677FF')
    return
  }

  saving.value = true
  try {
    const updated = await unwrap(
      eden.api.streamers({ id: streamerId.value }).patch({
        title,
        subtitle: form.subtitle.trim() || null,
        avatar: form.avatar.trim() || null,
        avatarManual: form.avatarManual,
        theme: form.theme.trim() || null,
        themeForced: form.themeForced,
        orderTemplate: form.orderTemplate.trim() || null,
        liveroomId: form.liveroomId.trim() || null,
        favicon: form.favicon.trim() || null,
        mobileCols: form.mobileCols,
        aliases: form.aliases,
      }),
    )
    fillForm(updated)
    auth.current = updated
    syncStreamerRef(updated.id, { title: updated.title, dirty: updated.dirty })
    message.success('站点配置已保存，记得点击顶部「发布」同步线上')
  } catch (err) {
    message.error(err instanceof ApiError ? err.message : '保存配置失败')
  } finally {
    saving.value = false
  }
}

onBeforeRouteLeave(() => {
  if (!isFormDirty.value) return true
  return window.confirm('当前页面有尚未保存的配置修改，确认离开？')
})

watch(streamerId, () => {
  fetchDetail()
})

onMounted(() => {
  fetchDetail()
})
</script>

<template>
  <a-spin :spinning="loading">
    <div class="space-y-4 max-w-860px">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-600 text-[#1F1F1F] m-0">站点配置与背景图</h2>
          <p class="text-sm text-[#595959] mt-0.5 mb-0">
            主播 ID：<code>{{ streamerId }}</code> · 绑定 UID：<code>{{ detail?.account.uid ?? '—' }}</code>
            （UID 由账号管理，如需修改请联系管理员）
          </p>
        </div>

        <a-button type="primary" :loading="saving" @click="handleSave">
          <template #icon><SaveOutlined /></template>
          {{ saveLabel }}
        </a-button>
      </div>

      <a-form layout="vertical">
        <a-card title="1. 基本信息" size="small" class="mb-4">
          <a-form-item label="歌单标题" required>
            <a-input v-model:value="form.title" placeholder="显示在页面标题与侧栏" :maxlength="100" />
          </a-form-item>
          <a-form-item label="副标题（可选）">
            <a-input v-model:value="form.subtitle" placeholder="如：点击卡片复制点歌口令" :maxlength="200" />
          </a-form-item>
        </a-card>

        <a-card title="2. 头像与图标" size="small" class="mb-4">
          <div class="flex flex-col sm:flex-row gap-4 items-start">
            <div class="flex-1 w-full">
              <a-form-item label="静态头像 URL（动态头像加载失败时的兜底地址）">
                <a-input v-model:value="form.avatar" placeholder="https://..." :maxlength="1000" />
              </a-form-item>
              <a-form-item label="手动指定头像（开启后仅使用上方静态地址，不通过 UID 动态解析）">
                <a-switch v-model:checked="form.avatarManual" />
              </a-form-item>
              <a-form-item label="站点 Favicon URL（可选，留空默认跟随头像）">
                <a-input v-model:value="form.favicon" placeholder="https://..." :maxlength="1000" />
              </a-form-item>
            </div>
            <div v-if="form.avatar" class="shrink-0 text-center">
              <img
                :src="form.avatar"
                alt="头像预览"
                referrerpolicy="no-referrer"
                class="w-20 h-20 rounded-full object-cover border border-gray-200"
              />
              <div class="text-xs text-gray-500 mt-1">静态头像预览</div>
            </div>
          </div>
        </a-card>

        <a-card title="3. 主题色与移动端列数" size="small" class="mb-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
            <a-form-item label="主题种子色（hex，留空使用默认 #1677FF）">
              <div class="flex items-center gap-2">
                <a-input v-model:value="form.theme" placeholder="#1677FF" :maxlength="16" />
                <span
                  class="w-8 h-8 rounded border border-gray-300 shrink-0 inline-block"
                  :style="{ backgroundColor: previewColor }"
                  :title="`实际派生种子色：${previewColor}`"
                />
              </div>
              <div class="text-xs text-gray-500 mt-1">
                保存后生效种子色：<code>{{ previewColor }}</code>
              </div>
            </a-form-item>

            <a-form-item label="强制使用原色做主色（不做浅淡色自动调整）">
              <a-switch v-model:checked="form.themeForced" />
            </a-form-item>
          </div>

          <a-form-item label="手机端默认列数（标签较多的歌单建议保持 1 列）">
            <a-radio-group v-model:value="form.mobileCols">
              <a-radio :value="1">1 列（默认）</a-radio>
              <a-radio :value="2">2 列</a-radio>
            </a-radio-group>
          </a-form-item>
        </a-card>

        <a-card title="4. 点歌口令与直播间" size="small" class="mb-4">
          <a-form-item label="点歌口令模板（支持占位符 {title} {singer} {lang} {tags}）">
            <a-input v-model:value="form.orderTemplate" placeholder="点歌 {title} {singer}" :maxlength="200" />
          </a-form-item>
          <a-form-item label="B 站直播间 ID（发布时自动派生 liveUrl）">
            <a-input v-model:value="form.liveroomId" inputmode="numeric" placeholder="如 32408436" :maxlength="32" />
          </a-form-item>
        </a-card>

        <a-card title="5. 中文访问别名（全局唯一）" size="small" class="mb-4">
          <p class="text-xs text-gray-500 mt-0 mb-3">
            例如设置「鸡蛋饼」后，观众访问 <code>/鸡蛋饼</code> 会自动匹配到本歌单并保持地址栏不变。
          </p>
          <div class="flex flex-wrap gap-2 mb-3">
            <a-tag
              v-for="alias in form.aliases"
              :key="alias"
              closable
              @close="removeAlias(alias)"
            >
              {{ alias }}
            </a-tag>
            <span v-if="form.aliases.length === 0" class="text-xs text-gray-400">暂无别名</span>
          </div>
          <div class="flex gap-2 max-w-360px">
            <a-input
              v-model:value="aliasInput"
              placeholder="输入中文或短别名后回车"
              @press-enter="addAlias"
            />
            <a-button @click="addAlias">
              <template #icon><PlusOutlined /></template>
              添加
            </a-button>
          </div>
        </a-card>
      </a-form>

      <a-card title="6. 背景图上传（独立提交，无需点上方保存配置）" size="small">
        <BackgroundUploader
          :streamer-id="streamerId"
          :background="detail?.background ?? null"
          @updated="fetchDetail"
        />
      </a-card>

      <div class="flex justify-end pb-6">
        <a-button type="primary" size="large" :loading="saving" @click="handleSave">
          <template #icon><SaveOutlined /></template>
          {{ saveLabel }}
        </a-button>
      </div>
    </div>
  </a-spin>
</template>
