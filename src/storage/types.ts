import type { Entry } from '../domain/types'

export interface EntryStore {
  all(): Promise<Entry[]>
  put(entry: Entry): Promise<void>
  /** 同一批记录全部写入或全部保留原状。 */
  putMany(entries: Entry[]): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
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
