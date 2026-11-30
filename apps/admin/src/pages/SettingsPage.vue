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
    <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      <!-- 左侧配置表单 -->
      <div class="xl:col-span-8 space-y-4">
        <a-form layout="vertical">
          <div class="studio-surface p-5 space-y-1 mb-4">
            <h3 class="text-base font-600 studio-text mt-0 mb-4">基本信息</h3>
            <a-form-item label="歌单标题" required>
              <a-input v-model:value="form.title" placeholder="显示在页面标题与侧栏" :maxlength="100" />
            </a-form-item>
            <a-form-item label="副标题（可选）" class="mb-0">
              <a-input v-model:value="form.subtitle" placeholder="如：点击卡片复制点歌口令" :maxlength="200" />
            </a-form-item>
          </div>

          <div class="studio-surface p-5 space-y-1 mb-4">
            <h3 class="text-base font-600 studio-text mt-0 mb-4">头像与图标</h3>
            <a-form-item label="静态头像 URL（动态头像加载失败时的兜底地址）">
              <a-input v-model:value="form.avatar" placeholder="https://..." :maxlength="1000" />
            </a-form-item>
            <a-form-item label="手动指定头像（开启后仅使用上方静态地址，不通过 UID 动态解析）">
              <a-switch v-model:checked="form.avatarManual" />
            </a-form-item>
            <a-form-item label="站点 Favicon URL（可选，留空默认跟随头像）" class="mb-0">
              <a-input v-model:value="form.favicon" placeholder="https://..." :maxlength="1000" />
            </a-form-item>
          </div>

          <div class="studio-surface p-5 space-y-1 mb-4">
            <h3 class="text-base font-600 studio-text mt-0 mb-4">主题色与移动端布局</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
              <a-form-item label="主题种子色（hex，留空使用默认 #1677FF）">
                <div class="flex items-center gap-2">
                  <a-input v-model:value="form.theme" placeholder="#1677FF" :maxlength="16" />
                  <span
                    class="w-8 h-8 rounded-lg border studio-border shrink-0 inline-block"
                    :style="{ backgroundColor: previewColor }"
                    :title="`实际派生种子色：${previewColor}`"
                  />
                </div>
                <div class="text-xs studio-text-muted mt-1">
                  保存后生效种子色：<code>{{ previewColor }}</code>
                </div>
              </a-form-item>

              <a-form-item label="强制使用原色做主色（不做浅淡色自动调整）">
                <a-switch v-model:checked="form.themeForced" />
              </a-form-item>
            </div>

            <a-form-item label="手机端默认列数（标签较多的歌单建议保持 1 列）" class="mb-0">
              <a-radio-group v-model:value="form.mobileCols">
                <a-radio :value="1">1 列（默认）</a-radio>
                <a-radio :value="2">2 列</a-radio>
              </a-radio-group>
            </a-form-item>
          </div>

          <div class="studio-surface p-5 space-y-1 mb-4">
            <h3 class="text-base font-600 studio-text mt-0 mb-4">点歌口令与直播间</h3>
            <a-form-item label="点歌口令模板（支持占位符 {title} {singer} {lang} {tags}）">
              <a-input v-model:value="form.orderTemplate" placeholder="点歌 {title} {singer}" :maxlength="200" />
            </a-form-item>
            <a-form-item label="B 站直播间 ID（发布时自动派生 liveUrl）" class="mb-0">
              <a-input v-model:value="form.liveroomId" inputmode="numeric" placeholder="如 32408436" :maxlength="32" />
            </a-form-item>
          </div>

          <div class="studio-surface p-5 mb-4">
            <h3 class="text-base font-600 studio-text mt-0 mb-1">中文访问别名（全局唯一）</h3>
            <p class="text-xs studio-text-secondary mt-0 mb-3">
              设置后观众访问 <code>/别名</code> 会自动匹配到本歌单并保持地址栏不变。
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
              <span v-if="form.aliases.length === 0" class="text-xs studio-text-muted">暂无别名</span>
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
          </div>
        </a-form>

        <div class="studio-surface p-5">
          <h3 class="text-base font-600 studio-text mt-0 mb-1">背景图上传</h3>
          <p class="text-xs studio-text-secondary mt-0 mb-4">
            背景图独立上传并自动生成双端 WebP，无需点击「保存配置」。
          </p>
          <BackgroundUploader
            :streamer-id="streamerId"
            :background="detail?.background ?? null"
            @updated="fetchDetail"
          />
        </div>
      </div>

      <!-- 右侧实时预览与保存卡 -->
      <aside class="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
        <div class="studio-surface overflow-hidden">
          <div
            class="h-20 relative"
            :style="{ background: `linear-gradient(135deg, ${previewColor}, ${previewColor}aa)` }"
          />
          <div class="px-5 pb-5 -mt-8 relative">
            <div class="flex items-end gap-3 mb-3">
              <img
                v-if="form.avatar"
                :src="form.avatar"
                alt="头像预览"
                referrerpolicy="no-referrer"
                class="w-16 h-16 rounded-2xl object-cover border-3 border-white dark:border-slate-900 shadow-md bg-white dark:bg-slate-800"
              />
              <div
                v-else
                class="w-16 h-16 rounded-2xl flex items-center justify-center text-xl font-700 text-white border-3 border-white dark:border-slate-900 shadow-md"
                :style="{ backgroundColor: previewColor }"
              >
                {{ (form.title || streamerId).slice(0, 1).toUpperCase() }}
              </div>
              <div class="min-w-0 pb-0.5">
                <div class="font-600 text-base studio-text truncate">
                  {{ form.title || streamerId }}
                </div>
                <div class="text-xs studio-text-secondary truncate">
                  {{ form.subtitle || '点击卡片复制点歌口令' }}
                </div>
              </div>
            </div>

            <div class="space-y-2 text-xs studio-text-secondary pt-3 border-t studio-border">
              <div class="flex justify-between">
                <span>主播 ID（登录/路径）</span>
                <code>{{ streamerId }}</code>
              </div>
              <div class="flex justify-between">
                <span>绑定 UID（管理员维护）</span>
                <code>{{ detail?.account.uid ?? '—' }}</code>
              </div>
              <div class="flex justify-between">
                <span>移动端默认列数</span>
                <span class="studio-text font-500">{{ form.mobileCols }} 列</span>
              </div>
              <div class="flex justify-between">
                <span>背景图状态</span>
                <span class="studio-text font-500">{{ detail?.background ? '已上传 WebP' : '未设置' }}</span>
              </div>
            </div>

            <a-button
              type="primary"
              size="large"
              block
              class="mt-5"
              :loading="saving"
              @click="handleSave"
            >
              <template #icon><SaveOutlined /></template>
              {{ saveLabel }}
            </a-button>

            <p v-if="isFormDirty" class="text-xs text-amber-600 dark:text-amber-300 text-center mt-2 mb-0">
              当前表单有未保存改动
            </p>
          </div>
        </div>
      </aside>
    </div>
  </a-spin>
</template>
