import { existsSync, readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { AppError } from '../../lib/errors'
import type { PublishFile, PublishResult, PublishTarget } from './index'
import { LocalDirTarget } from './local'

export const CF_DEFAULT_HEADERS = [
  '/*',
  '  Access-Control-Allow-Origin: *',
  '  Cache-Control: public, max-age=0, must-revalidate',
  '',
  '/bg/*',
  '  Access-Control-Allow-Origin: *',
  '  Cache-Control: public, max-age=31536000, immutable',
  ''
].join('\n')

export interface CfWorkerTargetOptions {
  /** 本地持久化发布目录：先落盘保存全量最新产物，再以整包快照同步至 Cloudflare */
  publishDir: string
  /** 公开访问前缀，如 https://data.vupsong.com */
  publicBaseUrl: string
  accountId: string
  apiToken: string
  workerName: string
  compatibilityDate?: string
  apiBaseUrl?: string
  timeoutMs?: number
  /** 允许测试注入 mock fetch，不触发真实网络请求 */
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>
}

interface ScannedAsset {
  urlPath: string
  hash: string
  size: number
  bytes: Uint8Array
  contentType: string
}

interface CfApiEnvelope<T> {
  success?: boolean
  result?: T
  errors?: Array<{ code?: number; message?: string }>
}

const SKIP_BASENAMES = new Set(['_headers', '_redirects', 'wrangler.toml', 'wrangler.json', 'wrangler.jsonc'])

function inferContentType(relPath: string): string {
  const ext = extname(relPath).toLowerCase()
  switch (ext) {
    case '.json':
      return 'application/json; charset=utf-8'
    case '.webp':
      return 'image/webp'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.png':
      return 'image/png'
    case '.txt':
      return 'text/plain; charset=utf-8'
    default:
      return 'application/octet-stream'
  }
}

/** 计算 Cloudflare 静态资产去重哈希（32 位小写十六进制；拼入扩展名防止同字节不同 MIME 冲突） */
export function computeCfAssetHash(bytes: Uint8Array, relPath: string): string {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(bytes)
  hasher.update('\0')
  hasher.update(extname(relPath).toLowerCase())
  return hasher.digest('hex').slice(0, 32)
}

async function scanPublishDirectory(rootDir: string): Promise<ScannedAsset[]> {
  if (!existsSync(rootDir)) return []
  const collected: ScannedAsset[] = []

  const walk = async (curDir: string, relPrefix: string): Promise<void> => {
    const entries = readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.includes('.tmp.')) continue
      if (!relPrefix && SKIP_BASENAMES.has(entry.name)) continue

      const fullPath = join(curDir, entry.name)
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await walk(fullPath, relPath)
      } else if (entry.isFile()) {
        const bytes = new Uint8Array(await Bun.file(fullPath).arrayBuffer())
        collected.push({
          urlPath: `/${relPath}`,
          hash: computeCfAssetHash(bytes, relPath),
          size: bytes.byteLength,
          bytes,
          contentType: inferContentType(relPath)
        })
      }
    }
  }

  await walk(rootDir, '')
  return collected
}

function formatCfErrors(envelope: CfApiEnvelope<unknown> | null, status: number): string {
  const errs = envelope?.errors
  if (Array.isArray(errs) && errs.length > 0) {
    return errs.map(e => (e.code ? `[${e.code}] ${e.message ?? ''}` : (e.message ?? ''))).join('；')
  }
  return `HTTP ${status}`
}

/**
 * 方案 B 发布目标：将静态发布目录整包原子推送到 Cloudflare Workers Static Assets
 * （纯 REST Direct Upload API，无需在 1C1G 服务器上安装或拉起 Node/wrangler）。
 */
export class CfWorkerTarget implements PublishTarget {
  private readonly local: LocalDirTarget
  private readonly publishDir: string
  private readonly baseUrl: string
  private readonly accountId: string
  private readonly apiToken: string
  private readonly workerName: string
  private readonly compatibilityDate: string
  private readonly apiBaseUrl: string
  private readonly timeoutMs: number
  private readonly fetcher: (input: string, init?: RequestInit) => Promise<Response>

  constructor(opts: CfWorkerTargetOptions) {
    const accountId = opts.accountId.trim()
    const apiToken = opts.apiToken.trim()
    const workerName = opts.workerName.trim()
    if (!accountId || !apiToken || !workerName) {
      throw new Error('启用 PUBLISH_TARGET=cf 必须完整配置 CF_ACCOUNT_ID、CF_API_TOKEN 与 CF_DATA_WORKER')
    }

    this.publishDir = opts.publishDir
    this.baseUrl = opts.publicBaseUrl.replace(/\/+$/, '')
    this.accountId = accountId
    this.apiToken = apiToken
    this.workerName = workerName
    this.compatibilityDate = opts.compatibilityDate ?? '2026-01-01'
    this.apiBaseUrl = (opts.apiBaseUrl ?? 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '')
    this.timeoutMs = opts.timeoutMs ?? 30_000
    this.fetcher = opts.fetcher ?? ((input, init) => fetch(input, init))
    this.local = new LocalDirTarget({
      publishDir: opts.publishDir,
      publicBaseUrl: this.baseUrl
    })
  }

  publicBaseUrl(): string {
    return this.baseUrl
  }

  private async requestCf<T>(url: string, init: RequestInit, stepLabel: string): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const res = await this.fetcher(url, { ...init, signal: controller.signal })
      let body: CfApiEnvelope<T> | null = null
      const text = await res.text()
      if (text) {
        try {
          body = JSON.parse(text) as CfApiEnvelope<T>
        } catch {
          body = null
        }
      }

      if (!res.ok || body?.success === false) {
        const detail = formatCfErrors(body, res.status)
        throw new AppError('UPSTREAM_ERROR', 502, `Cloudflare 发布失败（${stepLabel}）：${detail}`)
      }
      if (!body || body.result === undefined) {
        throw new AppError('UPSTREAM_ERROR', 502, `Cloudflare 返回结构异常（${stepLabel}）`)
      }
      return body.result
    } catch (err) {
      if (err instanceof AppError) throw err
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new AppError('UPSTREAM_ERROR', 502, `Cloudflare 请求超时（${stepLabel}）`)
      }
      const msg = err instanceof Error ? err.message : String(err)
      throw new AppError('UPSTREAM_ERROR', 502, `Cloudflare 网络异常（${stepLabel}）：${msg}`)
    } finally {
      clearTimeout(timer)
    }
  }

  private async deploySnapshot(): Promise<PublishResult> {
    // 扫描完整发布目录，组装全量资产清单（避免单主播发布抹掉其他主播资产）
    const assets = await scanPublishDirectory(this.publishDir)
    if (assets.length === 0) {
      throw new AppError('INTERNAL', 500, '发布目录为空，无法推送至 Cloudflare')
    }

    const manifest: Record<string, { hash: string; size: number }> = {}
    const byHash = new Map<string, ScannedAsset>()
    for (const asset of assets) {
      manifest[asset.urlPath] = { hash: asset.hash, size: asset.size }
      if (!byHash.has(asset.hash)) {
        byHash.set(asset.hash, asset)
      }
    }

    // Step 1：创建资产上传会话，由 Cloudflare 返回需要增量上传的哈希分桶
    const sessionUrl = `${this.apiBaseUrl}/accounts/${encodeURIComponent(this.accountId)}/workers/scripts/${encodeURIComponent(this.workerName)}/assets-upload-session`
    const session = await this.requestCf<{ jwt: string; buckets?: string[][] }>(
      sessionUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ manifest })
      },
      '创建资产上传会话'
    )

    if (!session.jwt) {
      throw new AppError('UPSTREAM_ERROR', 502, 'Cloudflare 未返回资产上传会话令牌')
    }

    // Step 2：仅上传 Cloudflare 尚缺的文件分桶（未改动文件自动跳过）
    const buckets = Array.isArray(session.buckets) ? session.buckets : []
    let completionJwt = session.jwt

    if (buckets.length > 0) {
      const uploadUrl = `${this.apiBaseUrl}/accounts/${encodeURIComponent(this.accountId)}/workers/assets/upload?base64=true`
      for (let i = 0; i < buckets.length; i++) {
        const bucket = buckets[i]!
        const form = new FormData()
        for (const hash of bucket) {
          const item = byHash.get(hash)
          if (!item) {
            throw new AppError('INTERNAL', 500, `资产分桶引用的哈希不存在：${hash}`)
          }
          const b64 = Buffer.from(item.bytes).toString('base64')
          form.append(hash, new File([b64], hash, { type: item.contentType }))
        }

        const uploadRes = await this.requestCf<{ jwt?: string }>(
          uploadUrl,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${session.jwt}` },
            body: form
          },
          `上传资产分桶 ${i + 1}/${buckets.length}`
        )
        if (uploadRes.jwt) {
          completionJwt = uploadRes.jwt
        }
      }
    }

    // Step 3：提交纯静态资产 Worker 版本（整包原子生效，附带 _headers 跨域与缓存策略）
    const deployUrl = `${this.apiBaseUrl}/accounts/${encodeURIComponent(this.accountId)}/workers/scripts/${encodeURIComponent(this.workerName)}`
    const metadata = {
      compatibility_date: this.compatibilityDate,
      assets: {
        jwt: completionJwt,
        config: {
          _headers: CF_DEFAULT_HEADERS
        }
      }
    }
    const deployForm = new FormData()
    deployForm.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))

    await this.requestCf<unknown>(
      deployUrl,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${this.apiToken}` },
        body: deployForm
      },
      '提交 Worker 静态资产版本'
    )

    return { publicBaseUrl: this.baseUrl }
  }

  async write(files: PublishFile[]): Promise<PublishResult> {
    // 先原子更新本地持久化发布目录（兼作本地快照备份，并保留其他已发布主播的文件）
    await this.local.write([
      ...files,
      {
        path: '_headers',
        content: CF_DEFAULT_HEADERS,
        contentType: 'text/plain; charset=utf-8',
        cacheControl: 'no-cache'
      }
    ])

    return this.deploySnapshot()
  }

  async remove(paths: string[], updateFiles: PublishFile[] = []): Promise<PublishResult> {
    // 先在本地发布目录移除已下线/删除主播的产物并重写清单，再将最新全量快照推送至 Cloudflare
    await this.local.remove(paths, [
      ...updateFiles,
      {
        path: '_headers',
        content: CF_DEFAULT_HEADERS,
        contentType: 'text/plain; charset=utf-8',
        cacheControl: 'no-cache'
      }
    ])

    return this.deploySnapshot()
  }
}
