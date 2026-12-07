/**
 * registry token 持久化（设计 §5.1）：IndexedDB 独立数据库 neomacros-registry，
 * store `registry-tokens`（keyPath = registryBaseUrl），与设备凭据（neomacros-panel/devices）分库——
 * registry 401 绝不进入设备凭据自愈分支（§5.4），物理分库是第一道隔离。
 */

export interface StoredRegistryToken {
  registryBaseUrl: string
  /** Bearer API key（neom_…） */
  token: string
  /** 签发时的用户名（仅供本地展示，权威来自 /-/whoami） */
  username: string
  createdAt: number
}

const DB_NAME = 'neomacros-registry'
const STORE = 'registry-tokens'
const VERSION = 1

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'registryBaseUrl' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'))
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失败'))
    })
  } finally {
    db.close()
  }
}

export async function loadRegistryToken(registryBaseUrl: string): Promise<StoredRegistryToken | undefined> {
  try {
    return await withStore('readonly', (s) =>
      s.get(registryBaseUrl) as IDBRequest<StoredRegistryToken | undefined>,
    )
  } catch {
    return undefined
  }
}

export async function saveRegistryToken(token: StoredRegistryToken): Promise<void> {
  await withStore('readwrite', (s) => s.put(token) as IDBRequest<IDBValidKey>)
}

export async function deleteRegistryToken(registryBaseUrl: string): Promise<void> {
  try {
    await withStore('readwrite', (s) => s.delete(registryBaseUrl) as IDBRequest<undefined>)
  } catch {
    /* 清理失败不阻塞主流程 */
  }
}
