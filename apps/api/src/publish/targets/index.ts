import type { Env } from '../../env'
import { CfWorkerTarget } from './cf'
import { LocalDirTarget } from './local'

export interface PublishFile {
  /** 相对发布根目录的路径，使用正斜杠，如 streamers/shio/config.json */
  path: string
  content: string | Uint8Array
  contentType: string
  cacheControl: string
}

export interface PublishResult {
  publicBaseUrl: string
}

export interface PublishTarget {
  /** 返回供背景图 URL 拼接的公开前缀；同源部署为空串 */
  publicBaseUrl(): string
  /** 将本次发布产物写出到目标存储 */
  write(files: PublishFile[]): Promise<PublishResult>
  /** 清理已下线/删除主播的静态产物，并原子更新清单等文件（如 streamers.json） */
  remove?(paths: string[], updateFiles?: PublishFile[]): Promise<PublishResult>
}

/** 按环境配置创建对应的发布目标（local = 本地目录；cf = Cloudflare Workers Static Assets） */
export function createPublishTarget(env: Env): PublishTarget {
  if (env.PUBLISH_TARGET === 'cf') {
    return new CfWorkerTarget({
      publishDir: env.PUBLISH_DIR,
      publicBaseUrl: env.PUBLIC_BASE_URL,
      accountId: env.CF_ACCOUNT_ID,
      apiToken: env.CF_API_TOKEN,
      workerName: env.CF_DATA_WORKER
    })
  }
  return new LocalDirTarget({
    publishDir: env.PUBLISH_DIR,
    publicBaseUrl: env.PUBLIC_BASE_URL
  })
}

export { CF_DEFAULT_HEADERS, CfWorkerTarget, computeCfAssetHash, type CfWorkerTargetOptions } from './cf'
export { LocalDirTarget, type LocalDirTargetOptions } from './local'
