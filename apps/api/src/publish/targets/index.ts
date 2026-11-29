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
}

export { LocalDirTarget, type LocalDirTargetOptions } from './local'
