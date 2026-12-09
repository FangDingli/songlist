import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import type { PublishFile, PublishResult, PublishTarget } from './index'

export interface LocalDirTargetOptions {
  /** 本地发布输出根目录，如 ./data-publish */
  publishDir: string
  /** 公开访问前缀，本地同源默认空串 */
  publicBaseUrl?: string
}

/** 校验目标路径严格位于发布根目录内，防止相对路径逃逸 */
function resolveSafeDest(rootDir: string, relPath: string): string {
  const normalized = relPath.replace(/^\/+/, '')
  const dest = resolve(rootDir, normalized)
  const rel = relative(rootDir, dest)
  if (!rel || rel.startsWith('..') || rel.includes(':')) {
    throw new Error(`非法发布文件路径：${relPath}`)
  }
  return dest
}

/**
 * 本地目录发布目标：采用单文件「临时文件 → rename」原子替换，不做整目录 swap，
 * 避免单主播发布删除其他主播产物；streamers.json 保证最后写出。
 */
export class LocalDirTarget implements PublishTarget {
  private readonly publishDir: string
  private readonly baseUrl: string

  constructor(options: LocalDirTargetOptions) {
    this.publishDir = resolve(options.publishDir)
    this.baseUrl = (options.publicBaseUrl ?? '').replace(/\/+$/, '')
  }

  publicBaseUrl(): string {
    return this.baseUrl
  }

  async write(files: PublishFile[]): Promise<PublishResult> {
    // 确保 streamers.json 始终最后替换，读者先看到最新 config/songs 再看到清单
    const ordered = [
      ...files.filter(f => f.path.replace(/^\/+/, '') !== 'streamers.json'),
      ...files.filter(f => f.path.replace(/^\/+/, '') === 'streamers.json')
    ]

    for (const f of ordered) {
      const dest = resolveSafeDest(this.publishDir, f.path)
      const tmp = `${dest}.tmp-${crypto.randomUUID()}`
      await mkdir(dirname(dest), { recursive: true })
      try {
        await Bun.write(tmp, f.content)
        await rename(tmp, dest)
      } catch (err) {
        await rm(tmp, { force: true }).catch(() => {})
        throw err
      }
    }

    return { publicBaseUrl: this.baseUrl }
  }

  async remove(paths: string[], updateFiles: PublishFile[] = []): Promise<PublishResult> {
    // 先更新清单（如 streamers.json）再删除目录，确保读者先看到最新清单而不读到半残目录
    if (updateFiles.length > 0) {
      await this.write(updateFiles)
    }

    for (const relPath of paths) {
      const dest = resolveSafeDest(this.publishDir, relPath)
      await rm(dest, { recursive: true, force: true })
    }

    return { publicBaseUrl: this.baseUrl }
  }
}
