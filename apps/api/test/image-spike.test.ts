import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// 使用仓库内自带的真实背景图作为 P0-3 spike 样本
const REPO_ROOT = resolve(import.meta.dir, '../../..')
const SAMPLE_JPG = join(REPO_ROOT, 'public/bg/shio/desktop.jpg')
const MAX_PIXELS = 4096 * 4096

let workDir = ''

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'songlist-p0-3-'))
})

afterAll(async () => {
  if (workDir) {
    await rm(workDir, { recursive: true, force: true })
  }
})

describe('P0-3 Bun.Image spike', () => {
  test('读取真实 JPG 元信息正常', async () => {
    const img = new Bun.Image(SAMPLE_JPG, { maxPixels: MAX_PIXELS, autoOrient: true })
    const meta = await img.metadata()

    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(1920)
    expect(meta.height).toBe(1080)
  })

  test('输出 mobile (1080, q=45) 与 desktop (1920, q=50) 两版 WebP', async () => {
    const mobilePath = join(workDir, 'mobile.webp')
    const desktopPath = join(workDir, 'desktop.webp')

    const mobileBytes = await new Bun.Image(SAMPLE_JPG, { maxPixels: MAX_PIXELS, autoOrient: true })
      .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 45 })
      .write(mobilePath)

    const desktopBytes = await new Bun.Image(SAMPLE_JPG, { maxPixels: MAX_PIXELS, autoOrient: true })
      .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 50 })
      .write(desktopPath)

    expect(mobileBytes).toBeGreaterThan(0)
    expect(desktopBytes).toBeGreaterThan(0)

    const mobileMeta = await new Bun.Image(mobilePath).metadata()
    const desktopMeta = await new Bun.Image(desktopPath).metadata()

    expect(mobileMeta).toEqual({ width: 1080, height: 608, format: 'webp' })
    expect(desktopMeta).toEqual({ width: 1920, height: 1080, format: 'webp' })
  })

  test('withoutEnlargement 生效，小图不会被放大', async () => {
    const smallPng = await new Bun.Image(SAMPLE_JPG, { maxPixels: MAX_PIXELS, autoOrient: true })
      .resize(320, 320, { fit: 'inside' })
      .png()
      .bytes()

    const out = await new Bun.Image(smallPng, { maxPixels: MAX_PIXELS, autoOrient: true })
      .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 45 })
      .bytes()

    const meta = await new Bun.Image(out).metadata()
    expect(meta.format).toBe('webp')
    expect(meta.width).toBe(320)
    expect(meta.height).toBe(180)
  })

  test('超出 maxPixels 时拒绝并返回 ERR_IMAGE_TOO_MANY_PIXELS', async () => {
    const img = new Bun.Image(SAMPLE_JPG, { maxPixels: 100 * 100, autoOrient: true })
    let errCode: string | undefined
    try {
      await img.metadata()
    } catch (err) {
      errCode = (err as { code?: string }).code
    }
    expect(errCode).toBe('ERR_IMAGE_TOO_MANY_PIXELS')
  })

  test('SVG 与非图片内容拒绝并返回 ERR_IMAGE_UNKNOWN_FORMAT', async () => {
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    let errCode: string | undefined
    try {
      await new Bun.Image(svgBytes, { maxPixels: MAX_PIXELS }).metadata()
    } catch (err) {
      errCode = (err as { code?: string }).code
    }
    expect(errCode).toBe('ERR_IMAGE_UNKNOWN_FORMAT')
  })

  test('静态编解码后端 (backend=bun，与 Linux 行为一致) 输出 WebP 正常', async () => {
    const prevBackend = Bun.Image.backend
    Bun.Image.backend = 'bun'
    try {
      const bytes = await new Bun.Image(SAMPLE_JPG, { maxPixels: MAX_PIXELS, autoOrient: true })
        .resize(1080, 1080, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 45 })
        .bytes()
      const meta = await new Bun.Image(bytes).metadata()
      expect(meta).toEqual({ width: 1080, height: 608, format: 'webp' })
    } finally {
      Bun.Image.backend = prevBackend
    }
  })
})
