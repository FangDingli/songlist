import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from '../src/env'
import { CF_DEFAULT_HEADERS, CfWorkerTarget, createPublishTarget } from '../src/publish/targets'

let tmpDir: string | null = null

afterEach(async () => {
  if (tmpDir) {
    await rm(tmpDir, { recursive: true, force: true })
    tmpDir = null
  }
})

describe('P4-4 CfWorkerTarget (Cloudflare Workers Static Assets Direct Upload)', () => {
  test('缺少 CF 必填凭证时启动即报错，createPublishTarget 按 PUBLISH_TARGET 正确分派', () => {
    expect(
      () =>
        new CfWorkerTarget({
          publishDir: '/tmp/x',
          publicBaseUrl: 'https://data.vupsong.com',
          accountId: '',
          apiToken: 'tok',
          workerName: 'vupsong-config-data'
        })
    ).toThrow(/CF_ACCOUNT_ID/)

    const localEnv = parseEnv({ PUBLISH_TARGET: 'local', PUBLIC_BASE_URL: '' })
    expect(createPublishTarget(localEnv).publicBaseUrl()).toBe('')

    const cfEnv = parseEnv({
      PUBLISH_TARGET: 'cf',
      PUBLIC_BASE_URL: 'https://data.vupsong.com/',
      CF_ACCOUNT_ID: 'acc-123',
      CF_API_TOKEN: 'tok-secret',
      CF_DATA_WORKER: 'vupsong-config-data'
    })
    const cfTarget = createPublishTarget(cfEnv)
    expect(cfTarget).toBeInstanceOf(CfWorkerTarget)
    expect(cfTarget.publicBaseUrl()).toBe('https://data.vupsong.com')
  })

  test('完整三步直传协议：落本地目录 → 创建会话 → 增量分桶上传 → 整包原子部署（单主播发布保留他人资产）', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'songlist-cf-target-'))

    const calls: Array<{ url: string; method: string; auth: string | null }> = []
    let capturedManifest: Record<string, { hash: string; size: number }> = {}
    let uploadedBucketEntries: Record<string, { text: string; type: string }> = {}
    interface DeployedMeta {
      compatibility_date?: string
      assets?: { jwt?: string; config?: { _headers?: string } }
    }
    let deployedMetadata: DeployedMeta | undefined

    const target = new CfWorkerTarget({
      publishDir: tmpDir,
      publicBaseUrl: 'https://data.vupsong.com/',
      accountId: 'acc_test_1',
      apiToken: 'cf_secret_token_do_not_leak',
      workerName: 'vupsong-config-data',
      fetcher: async (url, init) => {
        const method = init?.method ?? 'GET'
        const headers = new Headers(init?.headers)
        calls.push({ url, method, auth: headers.get('authorization') })

        if (url.endsWith('/assets-upload-session')) {
          const parsed = JSON.parse(String(init?.body)) as {
            manifest: Record<string, { hash: string; size: number }>
          }
          capturedManifest = parsed.manifest
          const allHashes = Object.values(parsed.manifest).map(v => v.hash)
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                jwt: 'upload_session_jwt_1',
                buckets: [allHashes]
              }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }

        if (url.includes('/workers/assets/upload?base64=true')) {
          const form = init?.body as FormData
          uploadedBucketEntries = {}
          for (const [key, val] of form.entries()) {
            const file = val as unknown as File
            uploadedBucketEntries[key] = { text: await file.text(), type: file.type }
          }
          return new Response(
            JSON.stringify({
              success: true,
              result: { jwt: 'completion_jwt_final' }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }

        if (url.endsWith('/workers/scripts/vupsong-config-data') && method === 'PUT') {
          const form = init?.body as FormData
          const metaPart = form.get('metadata') as Blob
          deployedMetadata = JSON.parse(await metaPart.text())
          return new Response(JSON.stringify({ success: true, result: { id: 'vupsong-config-data' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          })
        }

        return new Response('unexpected url', { status: 404 })
      }
    })

    // 第一次发布主播 A
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02])
    const res1 = await target.write([
      {
        path: 'streamers.json',
        content: JSON.stringify([{ id: 'alpha', config: { title: 'A' } }]),
        contentType: 'application/json',
        cacheControl: 'public, max-age=0, must-revalidate'
      },
      {
        path: 'streamers/alpha/config.json',
        content: JSON.stringify({ title: 'A' }),
        contentType: 'application/json',
        cacheControl: 'public, max-age=0, must-revalidate'
      },
      {
        path: 'bg/alpha/hash1-desktop.webp',
        content: webpBytes,
        contentType: 'image/webp',
        cacheControl: 'public, max-age=31536000, immutable'
      }
    ])

    expect(res1.publicBaseUrl).toBe('https://data.vupsong.com')
    expect(existsSync(join(tmpDir, '_headers'))).toBe(true)

    // 校验 3 步顺序与鉴权头切换
    expect(calls).toHaveLength(3)
    expect(calls[0]!.auth).toBe('Bearer cf_secret_token_do_not_leak')
    expect(calls[1]!.auth).toBe('Bearer upload_session_jwt_1')
    expect(calls[2]!.auth).toBe('Bearer cf_secret_token_do_not_leak')

    // _headers 不应进入资产 manifest，而是写入 metadata.assets.config._headers
    expect(capturedManifest['/_headers']).toBeUndefined()
    expect(Object.keys(capturedManifest).sort()).toEqual([
      '/bg/alpha/hash1-desktop.webp',
      '/streamers.json',
      '/streamers/alpha/config.json'
    ])

    // 校验 base64 上传内容可无损还原
    const bgHash = capturedManifest['/bg/alpha/hash1-desktop.webp']!.hash
    expect(Buffer.from(uploadedBucketEntries[bgHash]!.text, 'base64')).toEqual(Buffer.from(webpBytes))
    expect(uploadedBucketEntries[bgHash]!.type).toBe('image/webp')

    // 校验最终部署 metadata
    expect(deployedMetadata).toEqual({
      compatibility_date: '2026-01-01',
      assets: {
        jwt: 'completion_jwt_final',
        config: {
          _headers: CF_DEFAULT_HEADERS
        }
      }
    })

    // 第二次仅发布主播 B，必须同时携带目录内已有的主播 A 文件（防止整包覆盖擦除 A）
    await target.write([
      {
        path: 'streamers.json',
        content: JSON.stringify([
          { id: 'alpha', config: { title: 'A' } },
          { id: 'beta', config: { title: 'B' } }
        ]),
        contentType: 'application/json',
        cacheControl: 'public, max-age=0, must-revalidate'
      },
      {
        path: 'streamers/beta/config.json',
        content: JSON.stringify({ title: 'B' }),
        contentType: 'application/json',
        cacheControl: 'public, max-age=0, must-revalidate'
      }
    ])

    expect(Object.keys(capturedManifest).sort()).toEqual([
      '/bg/alpha/hash1-desktop.webp',
      '/streamers.json',
      '/streamers/alpha/config.json',
      '/streamers/beta/config.json'
    ])

    // 下线/删除主播 A 后，本地目录清理 A 并推送仅含 B 的新快照
    await target.remove(
      ['streamers/alpha', 'bg/alpha'],
      [
        {
          path: 'streamers.json',
          content: JSON.stringify([{ id: 'beta', config: { title: 'B' } }]),
          contentType: 'application/json',
          cacheControl: 'public, max-age=0, must-revalidate'
        }
      ]
    )

    expect(existsSync(join(tmpDir, 'streamers', 'alpha'))).toBe(false)
    expect(existsSync(join(tmpDir, 'bg', 'alpha'))).toBe(false)
    expect(Object.keys(capturedManifest).sort()).toEqual(['/streamers.json', '/streamers/beta/config.json'])
  })

  test('所有文件均已缓存（buckets 为空）时跳过分桶上传；CF 报错返回 502 且不泄漏 API Token', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'songlist-cf-cached-'))
    const urls: string[] = []
    let deployedJwt = ''

    const target = new CfWorkerTarget({
      publishDir: tmpDir,
      publicBaseUrl: 'https://data.vupsong.com',
      accountId: 'acc_test_2',
      apiToken: 'super_secret_token_999',
      workerName: 'vupsong-config-data',
      fetcher: async (url, init) => {
        urls.push(url)
        if (url.endsWith('/assets-upload-session')) {
          return new Response(
            JSON.stringify({ success: true, result: { jwt: 'direct_completion_jwt', buckets: [] } }),
            {
              status: 200
            }
          )
        }
        const form = init?.body as FormData
        const meta = JSON.parse(await (form.get('metadata') as Blob).text()) as { assets: { jwt: string } }
        deployedJwt = meta.assets.jwt
        return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 })
      }
    })

    await target.write([
      {
        path: 'streamers.json',
        content: '[]',
        contentType: 'application/json',
        cacheControl: 'public, max-age=0, must-revalidate'
      }
    ])

    expect(urls).toHaveLength(2)
    expect(urls.some(u => u.includes('/workers/assets/upload'))).toBe(false)
    expect(deployedJwt).toBe('direct_completion_jwt')

    // 模拟 Cloudflare 鉴权失败（403）
    const failing = new CfWorkerTarget({
      publishDir: tmpDir,
      publicBaseUrl: 'https://data.vupsong.com',
      accountId: 'acc_test_2',
      apiToken: 'super_secret_token_999',
      workerName: 'vupsong-config-data',
      fetcher: async () =>
        new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), {
          status: 403
        })
    })

    try {
      await failing.write([
        { path: 'streamers.json', content: '[]', contentType: 'application/json', cacheControl: 'no-cache' }
      ])
      throw new Error('should have failed')
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      expect(msg).toContain('Authentication error')
      expect(msg).not.toContain('super_secret_token_999')
    }
  })
})
