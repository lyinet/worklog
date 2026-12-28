import type { Entry } from '../domain/types'

export interface EntryChanges {
  writes: Entry[]
  deletes?: string[]
}

export interface EntryStore {
  all(): Promise<Entry[]>
  put(entry: Entry): Promise<void>
  /** 同一批记录全部写入或全部保留原状。 */
  putMany(entries: Entry[]): Promise<void>
  /** 共享数据库在同一个读写事务里计算并执行变更，避免其他页面在检查之后插入写入。 */
  applyChanges?<T extends EntryChanges>(plan: (all: Entry[]) => T): Promise<T>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

/** 单页面内存库和注入的简单存储由调用方的 writer 串行保护。 */
export async function applyEntryChanges<T extends EntryChanges>(
  store: EntryStore,
  plan: (all: Entry[]) => T,
): Promise<T> {
  if (store.applyChanges) return store.applyChanges(plan)
  const changes = plan(await store.all())
  for (const entry of changes.writes) await store.put(entry)
  for (const id of changes.deletes ?? []) await store.delete(id)
  return changes
}

/** In-memory store for tests and for environments without IndexedDB. */
export class MemoryStore implements EntryStore {
  private readonly map = new Map<string, Entry>()

  async all(): Promise<Entry[]> {
    return [...this.map.values()]
  }

  async put(entry: Entry): Promise<void> {
    this.map.set(entry.id, entry)
  }

  async putMany(entries: Entry[]): Promise<void> {
    // 先读取整批键，避免某条记录读取失败时只写入了前半批。
    const batch = new Map<string, Entry>()
    for (const entry of entries) batch.set(entry.id, entry)
    for (const [id, entry] of batch) this.map.set(id, entry)
  }

  async delete(id: string): Promise<void> {
    this.map.delete(id)
  }

  async clear(): Promise<void> {
    this.map.clear()
  }
}
