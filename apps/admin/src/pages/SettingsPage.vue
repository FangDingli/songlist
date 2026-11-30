<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { message } from 'antdv-next'
import { deriveSeed, HEX_COLOR_RE, normalizeHexColor } from '@songlist/shared'
import { PlusOutlined, SaveOutlined } from '@antdv-next/icons'
import { ApiError, eden, unwrap } from '../api/client'
import { auth, loadStreamerDetail, syncStreamerRef, type StreamerDetail } from '../stores/auth'
import BackgroundUploader from '../components/BackgroundUploader.vue'
import StreamerAvatar from '../components/StreamerAvatar.vue'

const PRESET_THEMES = [
  { name: '拂晓蓝', hex: '#1677FF' },
  { name: '法式洋红', hex: '#EB2F96' },
  { name: '酱紫', hex: '#722ED1' },
  { name: '明青', hex: '#13C2C2' },
  { name: '日暮橙', hex: '#FA8C16' },
  { name: '极光绿', hex: '#52C41A' },
]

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

const previewCommand = computed(() => {
  const tpl = form.orderTemplate.trim() || '点歌 {title} {singer}'
  return tpl
    .replaceAll('{title}', '晴天')
    .replaceAll('{singer}', '周杰伦')
    .replaceAll('{lang}', '国语')
    .replaceAll('{tags}', '流行')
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
            <h3 class="text-sm font-600 studio-text mt-0 mb-4 pb-2.5 border-b studio-border">基本信息</h3>
            <a-form-item label="歌单标题" required>
              <a-input v-model:value="form.title" placeholder="显示在页面标题与侧栏" :maxlength="100" />
            </a-form-item>
            <a-form-item label="副标题（可选）" class="mb-0">
              <a-input v-model:value="form.subtitle" placeholder="如：点击卡片复制点歌口令" :maxlength="200" />
            </a-form-item>
          </div>

          <div class="studio-surface p-5 space-y-1 mb-4">
            <h3 class="text-sm font-600 studio-text mt-0 mb-4 pb-2.5 border-b studio-border">头像与图标</h3>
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
            <h3 class="text-sm font-600 studio-text mt-0 mb-4 pb-2.5 border-b studio-border">主题色与移动端布局</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
              <a-form-item label="主题种子色（hex，留空使用默认 #1677FF）">
                <div class="flex items-center gap-2">
                  <a-input v-model:value="form.theme" placeholder="#1677FF" :maxlength="16" />
                  <span
                    class="w-8 h-8 rounded-[6px] border studio-border shrink-0 inline-block"
                    :style="{ backgroundColor: previewColor }"
                    :title="`实际派生种子色：${previewColor}`"
                  />
                </div>
                <div class="flex items-center gap-1.5 mt-2 flex-wrap">
                  <span class="text-xs studio-text-muted">快捷选色：</span>
                  <button
                    v-for="preset in PRESET_THEMES"
                    :key="preset.hex"
                    type="button"
                    class="w-5 h-5 rounded-[4px] border cursor-pointer transition-transform"
                    :class="previewColor.toUpperCase() === preset.hex ? 'border-[var(--s-text)] scale-110' : 'studio-border'"
                    :style="{ backgroundColor: preset.hex }"
                    :title="`${preset.name} ${preset.hex}`"
                    @click="form.theme = preset.hex"
                  />
                </div>
                <div class="text-xs studio-text-muted mt-1.5">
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
            <h3 class="text-sm font-600 studio-text mt-0 mb-4 pb-2.5 border-b studio-border">点歌口令与直播间</h3>
            <a-form-item label="点歌口令模板（支持占位符 {title} {singer} {lang} {tags}）">
              <a-input v-model:value="form.orderTemplate" placeholder="点歌 {title} {singer}" :maxlength="200" />
            </a-form-item>
            <a-form-item label="B 站直播间 ID（发布时自动派生 liveUrl）" class="mb-0">
              <a-input v-model:value="form.liveroomId" inputmode="numeric" placeholder="如 32408436" :maxlength="32" />
            </a-form-item>
          </div>

          <div class="studio-surface p-5 mb-4">
            <h3 class="text-sm font-600 studio-text mt-0 mb-1">中文访问别名（全局唯一）</h3>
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
          <h3 class="text-sm font-600 studio-text mt-0 mb-1">背景图上传</h3>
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

      <!-- 右侧：真实观众页迷你预览 + 保存操作 -->
      <aside class="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
        <div class="studio-surface overflow-hidden">
          <div class="px-4 py-2.5 studio-subtle border-b studio-border flex items-center justify-between text-xs">
            <span class="font-500 studio-text">观众端实时预览</span>
            <span class="font-mono studio-text-muted">/{{ streamerId }}</span>
          </div>

          <!-- 主播主题色顶条 -->
          <div class="h-1.5 w-full" :style="{ backgroundColor: previewColor }" />

          <div class="p-4 space-y-4">
            <!-- 主播名片预览 -->
            <div class="flex items-center gap-3">
              <StreamerAvatar
                :uid="detail?.account.uid"
                :avatar="form.avatar"
                :avatar-manual="form.avatarManual"
                :title="form.title || streamerId"
                :theme="previewColor"
                :size="48"
              />
              <div class="min-w-0 flex-1">
                <div class="font-600 text-base studio-text truncate">
                  {{ form.title || streamerId }}
                </div>
                <div class="text-xs studio-text-secondary truncate mt-0.5">
                  {{ form.subtitle || '点击卡片复制点歌口令' }}
                </div>
              </div>
            </div>

            <!-- 随 mobileCols 与 previewColor 实时联动的迷你歌卡 -->
            <div class="studio-subtle rounded-[6px] p-3 space-y-2.5">
              <div class="flex items-center justify-between text-[11px] studio-text-muted">
                <span>手机端 {{ form.mobileCols }} 列卡片效果</span>
                <span class="font-mono">{{ previewColor }}</span>
              </div>
              <div
                class="grid gap-2"
                :class="form.mobileCols === 2 ? 'grid-cols-2' : 'grid-cols-1'"
              >
                <div
                  class="rounded-[6px] border p-2.5 bg-[var(--s-surface)]"
                  :style="{ borderColor: `${previewColor}66` }"
                >
                  <div class="font-600 text-xs studio-text truncate">晴天</div>
                  <div class="text-[11px] studio-text-secondary truncate mt-0.5">周杰伦</div>
                  <div class="mt-1.5 flex gap-1">
                    <span
                      class="text-[10px] px-1.5 py-0.2 rounded-[4px] text-white"
                      :style="{ backgroundColor: previewColor }"
                    >
                      流行
                    </span>
                    <span class="text-[10px] px-1.5 py-0.2 rounded-[4px] studio-subtle studio-text-secondary">
                      国语
                    </span>
                  </div>
                </div>

                <div class="rounded-[6px] border studio-border p-2.5 bg-[var(--s-surface)]">
                  <div class="font-600 text-xs studio-text truncate">Lemon</div>
                  <div class="text-[11px] studio-text-secondary truncate mt-0.5">米津玄师</div>
                  <div class="mt-1.5 flex gap-1">
                    <span class="text-[10px] px-1.5 py-0.2 rounded-[4px] bg-[#FFFBE6] text-[#AD6800] border border-[#FFE58F]">
                      30SC
                    </span>
                    <span class="text-[10px] px-1.5 py-0.2 rounded-[4px] studio-subtle studio-text-secondary">
                      日语
                    </span>
                  </div>
                </div>
              </div>

              <!-- 实时口令预览 -->
              <div class="pt-2 border-t studio-border text-xs">
                <div class="text-[11px] studio-text-muted mb-1">点击「晴天」后复制的口令：</div>
                <div class="px-2.5 py-1.5 rounded-[4px] bg-[var(--s-surface)] border studio-border font-mono text-xs studio-text break-all">
                  {{ previewCommand }}
                </div>
              </div>
            </div>

            <!-- 元数据摘要 -->
            <div class="space-y-1.5 text-xs studio-text-secondary pt-1">
              <div class="flex justify-between">
                <span>绑定 UID（管理员维护）</span>
                <code class="tabular-nums">{{ detail?.account.uid ?? '—' }}</code>
              </div>
              <div class="flex justify-between">
                <span>背景图状态</span>
                <span class="studio-text font-500">{{ detail?.background ? '已上传 WebP' : '未设置' }}</span>
              </div>
              <div class="flex justify-between">
                <span>中文别名</span>
                <span class="studio-text font-500 tabular-nums">{{ form.aliases.length }} 个</span>
              </div>
            </div>

            <a-button
              type="primary"
              size="large"
              block
              :loading="saving"
              @click="handleSave"
            >
              <template #icon><SaveOutlined /></template>
              {{ saveLabel }}
            </a-button>

            <p v-if="isFormDirty" class="text-xs text-[#FAAD14] text-center mt-0 mb-0">
              当前表单有尚未保存的配置修改
            </p>
          </div>
        </div>
      </aside>
    </div>
  </a-spin>
</template>
