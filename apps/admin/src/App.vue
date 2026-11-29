<script setup lang="ts">
import { reactive, ref } from 'vue'
import { message, type TableColumnsType, type UploadFile } from 'antdv-next'
import zhCN from 'antdv-next/locale/zh_CN'
import { InboxOutlined, PlusOutlined } from '@antdv-next/icons'
import { SHARED_PACKAGE_NAME } from '@songlist/shared'
import { apiClient } from './api/client'

interface DemoSong {
  key: number
  title: string
  singer: string
  lang: string
}

const formState = reactive({
  title: '',
  singer: '',
  lang: '国语',
})

const songs = ref<DemoSong[]>([
  { key: 1, title: '晴天', singer: '周杰伦', lang: '国语' },
  { key: 2, title: 'Lemon', singer: '米津玄师', lang: '日语' },
])

const columns: TableColumnsType<DemoSong> = [
  { title: '歌名', dataIndex: 'title', key: 'title' },
  { title: '歌手', dataIndex: 'singer', key: 'singer' },
  { title: '语种', dataIndex: 'lang', key: 'lang' },
]

const fileList = ref<UploadFile[]>([])
const helloName = ref('主播')
const helloResult = ref('')
const helloLoading = ref(false)

async function handlePingApi() {
  helloLoading.value = true
  try {
    const { data, error } = await apiClient.api.hello.post({ name: helloName.value })
    if (error) {
      message.error(`接口返回错误：${error.status}`)
      return
    }
    // 此处 data.greeting 由 Eden treaty 端到端推导为 string
    helloResult.value = `${data.greeting}（${data.shared}）`
    message.success(helloResult.value)
  } catch {
    message.error('无法连接 API（请先启动 bun run dev:api）')
  } finally {
    helloLoading.value = false
  }
}

function handleAdd() {
  const title = formState.title.trim()
  if (!title) {
    message.warning('请输入歌名')
    return
  }
  songs.value = [
    ...songs.value,
    {
      key: Date.now(),
      title,
      singer: formState.singer.trim() || '未知',
      lang: formState.lang.trim() || '未知',
    },
  ]
  formState.title = ''
  formState.singer = ''
  message.success(`已添加「${title}」`)
}

function beforeUpload(file: UploadFile) {
  fileList.value = [file]
  message.info(`已选择文件：${file.name}（P0-2 验证模式，不触发网络上传）`)
  return false
}
</script>

<template>
  <a-config-provider
    :locale="zhCN"
    :theme="{ token: { colorPrimary: '#1677FF' } }"
  >
    <main class="max-w-960px mx-auto p-6 space-y-6">
      <div class="flex items-center justify-between">
        <div>
          <h1 class="text-xl font-600 m-0">歌单管理后台 · P0-2 Antdv-Next 集成验证</h1>
          <p class="text-sm a-text-secondary mt-1 mb-0">
            共享包：{{ SHARED_PACKAGE_NAME }} · presetAntd + AntdvNextResolver
          </p>
        </div>
        <a-tag color="blue">Antdv-Next + UnoCSS</a-tag>
      </div>

      <a-card title="Form 验证（新增示例歌曲）" size="small">
        <a-form layout="inline" :model="formState" @finish="handleAdd">
          <a-form-item label="歌名" name="title">
            <a-input v-model:value="formState.title" placeholder="输入歌名" />
          </a-form-item>
          <a-form-item label="歌手" name="singer">
            <a-input v-model:value="formState.singer" placeholder="输入歌手" />
          </a-form-item>
          <a-form-item label="语种" name="lang">
            <a-input v-model:value="formState.lang" placeholder="如 国语" />
          </a-form-item>
          <a-form-item>
            <a-button type="primary" html-type="submit">
              <template #icon><PlusOutlined /></template>
              添加
            </a-button>
          </a-form-item>
        </a-form>
      </a-card>

      <a-card title="Table 验证" size="small">
        <a-table
          :columns="columns"
          :data-source="songs"
          :pagination="{ pageSize: 5 }"
          size="small"
        />
      </a-card>

      <a-card title="Upload 验证" size="small">
        <a-upload-dragger
          v-model:file-list="fileList"
          :before-upload="beforeUpload"
          :max-count="1"
        >
          <p class="text-3xl a-text-primary mb-2">
            <InboxOutlined />
          </p>
          <p class="text-base m-0">点击或拖拽文件到此区域验证 Upload 组件</p>
        </a-upload-dragger>
      </a-card>

      <a-card title="P0-4 Elysia + Zod + Eden 类型联调验证" size="small">
        <a-space>
          <a-input v-model:value="helloName" placeholder="输入名称" class="w-48" />
          <a-button type="primary" :loading="helloLoading" @click="handlePingApi">
            调用 POST /api/hello
          </a-button>
          <span v-if="helloResult" class="text-sm">{{ helloResult }}</span>
        </a-space>
      </a-card>
    </main>
  </a-config-provider>
</template>
