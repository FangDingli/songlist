import { AppError } from './errors'

const chains = new Map<string, Promise<void>>()
const activeBusy = new Set<string>()

/** 排队锁：用于普通歌曲/配置/背景图写操作，按主播串行避免写冲突 */
export function withLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.then(
    () => {},
    () => {},
  )
  chains.set(key, tail)
  tail.finally(() => {
    if (chains.get(key) === tail) chains.delete(key)
  })
  return run
}

/** 非阻塞互斥锁：用于发布、导入等长任务，已有进行中请求时立即抛 409 */
export async function tryWithLock<T>(
  key: string,
  code: 'PUBLISH_LOCKED' | 'IMPORT_LOCKED',
  message: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  if (activeBusy.has(key)) {
    throw new AppError(code, 409, message)
  }
  activeBusy.add(key)
  try {
    return await withLock(key, fn)
  } finally {
    activeBusy.delete(key)
  }
}

export const withStreamerLock = <T>(id: string, fn: () => Promise<T> | T) =>
  withLock(`streamer:${id}`, fn)

export const tryStreamerLock = <T>(
  id: string,
  code: 'PUBLISH_LOCKED' | 'IMPORT_LOCKED',
  message: string,
  fn: () => Promise<T> | T,
) => tryWithLock(`streamer:${id}`, code, message, fn)

export const tryGlobalPublishLock = <T>(fn: () => Promise<T> | T) =>
  tryWithLock('publish:all', 'PUBLISH_LOCKED', '批量发布正在进行中', fn)
