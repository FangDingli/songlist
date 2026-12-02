import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalDirTarget, type PublishFile } from '../src/publish/targets'

const NO_CACHE = 'public, max-age=0, must-revalidate'
const IMMUTABLE = 'public, max-age=31536000, immutable'

let publishDir = ''

beforeAll(async () => {
  publishDir = await mkdtemp(join(tmpdir(), 'songlist-p0-5-'))
})

afterAll(async () => {
  if (publishDir) {
    await rm(publishDir, { recursive: true, force: true })
  }
})

/** 递归收集目录下所有相对路径，用于断言无临时文件残留 */
async function listRelativeFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...(await listRelativeFiles(join(dir, entry.name), rel)))
    } else {
      out.push(rel)
    }
  }
  return out.sort()
}

describe('P0-5 LocalDirTarget spike', () => {
  test('生成完整最小发布目录且所有 JSON 可解析、无 .tmp 残留', async () => {
    const target = new LocalDirTarget({ publishDir, publicBaseUrl: '' })
    const config = {
      title: '示例歌单',
      uid: '123456',
      userProfileUrl: 'https://space.bilibili.com/123456',
      bg: {
        mobile: '/bg/demo/abc123-mobile.webp',
        desktop: '/bg/demo/abc123-desktop.webp'
      },
      songsUpdatedAt: '2026-11-29'
    }
    const songs = [{ title: '晴天', singer: '周杰伦', lang: '国语', genre: '流行' }]
    const manifest = [{ id: 'demo', config }]
    const fakeWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46])

    const files: PublishFile[] = [
      // 刻意把 streamers.json 放前面，验证 target 仍会最后写出且不丢失
      {
        path: 'streamers.json',
        content: JSON.stringify(manifest),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      },
      { path: 'bg/demo/abc123-mobile.webp', content: fakeWebp, contentType: 'image/webp', cacheControl: IMMUTABLE },
      { path: 'bg/demo/abc123-desktop.webp', content: fakeWebp, contentType: 'image/webp', cacheControl: IMMUTABLE },
      {
        path: 'streamers/demo/config.json',
        content: JSON.stringify(config),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      },
      {
        path: 'streamers/demo/songs.json',
        content: JSON.stringify(songs),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      }
    ]

    const result = await target.write(files)
    expect(result.publicBaseUrl).toBe('')

    const written = await listRelativeFiles(publishDir)
    expect(written).toEqual([
      'bg/demo/abc123-desktop.webp',
      'bg/demo/abc123-mobile.webp',
      'streamers.json',
      'streamers/demo/config.json',
      'streamers/demo/songs.json'
    ])
    expect(written.some(p => p.includes('.tmp-'))).toBe(false)

    expect(await Bun.file(join(publishDir, 'streamers/demo/config.json')).json()).toEqual(config)
    expect(await Bun.file(join(publishDir, 'streamers/demo/songs.json')).json()).toEqual(songs)
    expect(await Bun.file(join(publishDir, 'streamers.json')).json()).toEqual(manifest)
    expect(new Uint8Array(await Bun.file(join(publishDir, 'bg/demo/abc123-mobile.webp')).arrayBuffer())).toEqual(
      fakeWebp
    )
  })

  test('单主播增量发布不会删除其他已发布主播的文件', async () => {
    const target = new LocalDirTarget({ publishDir, publicBaseUrl: 'https://data.vupsong.com/' })
    expect(target.publicBaseUrl()).toBe('https://data.vupsong.com')

    const demoConfig = await Bun.file(join(publishDir, 'streamers/demo/config.json')).json()
    const demo2Config = {
      title: '主播二号',
      uid: '654321',
      userProfileUrl: 'https://space.bilibili.com/654321'
    }
    const demo2Songs = [{ title: 'Lemon', singer: '米津玄师', lang: '日语', genre: '流行' }]
    const nextManifest = [
      { id: 'demo', config: demoConfig },
      { id: 'demo2', config: demo2Config }
    ]

    await target.write([
      {
        path: 'streamers/demo2/config.json',
        content: JSON.stringify(demo2Config),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      },
      {
        path: 'streamers/demo2/songs.json',
        content: JSON.stringify(demo2Songs),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      },
      {
        path: 'streamers.json',
        content: JSON.stringify(nextManifest),
        contentType: 'application/json',
        cacheControl: NO_CACHE
      }
    ])

    const written = await listRelativeFiles(publishDir)
    expect(written).toContain('streamers/demo/config.json')
    expect(written).toContain('streamers/demo/songs.json')
    expect(written).toContain('streamers/demo2/config.json')
    expect(written).toContain('streamers/demo2/songs.json')
    expect(await Bun.file(join(publishDir, 'streamers.json')).json()).toEqual(nextManifest)
  })

  test('拒绝路径穿越写入', async () => {
    const target = new LocalDirTarget({ publishDir })
    let caught: Error | undefined
    try {
      await target.write([
        { path: '../escape.json', content: '{}', contentType: 'application/json', cacheControl: NO_CACHE }
      ])
    } catch (err) {
      caught = err as Error
    }
    expect(caught).toBeDefined()
    expect(caught?.message).toContain('非法发布文件路径')
  })
})
