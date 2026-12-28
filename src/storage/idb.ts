import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Entry } from '../domain/types'
import type { EntryChanges, EntryStore } from './types'

interface WorklogDB extends DBSchema {
  entries: {
    key: string
    value: Entry
    indexes: { createdAt: number }
  }
}

const DB_NAME = 'worklog'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<WorklogDB>> | null = null

function db() {
  dbPromise ??= openDB<WorklogDB>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      if (!database.objectStoreNames.contains('entries')) {
        const store = database.createObjectStore('entries', { keyPath: 'id' })
        store.createIndex('createdAt', 'createdAt')
      }
    },
  })
  return dbPromise
}

export class IndexedDBStore implements EntryStore {
  async all(): Promise<Entry[]> {
    return (await db()).getAll('entries')
  }

  async put(entry: Entry): Promise<void> {
    await (await db()).put('entries', entry)
  }

  async putMany(entries: Entry[]): Promise<void> {
    if (!entries.length) return
    await this.applyChanges({ writes: entries })
  }

  async applyChanges<T extends EntryChanges>(plan: T | ((all: Entry[]) => T)): Promise<T> {
    const tx = (await db()).transaction('entries', 'readwrite')
    const writes: Promise<unknown>[] = []
    try {
      const changes = typeof plan === 'function' ? plan(await tx.store.getAll()) : plan
      for (const entry of changes.writes) writes.push(tx.store.put(entry))
      for (const id of changes.deletes ?? []) writes.push(tx.store.delete(id))
      await Promise.all([...writes, tx.done])
      return changes
    } catch (cause) {
      // 同步抛错时撤销已排入的写入。请求失败时事务可能已自行中止，保留原始错误。
      try {
        tx.abort()
      } catch {
        // 已结束的事务无法再次 abort。
      }
      await Promise.allSettled([...writes, tx.done])
      throw cause
    }
  }

  async delete(id: string): Promise<void> {
    await (await db()).delete('entries', id)
  }

  async clear(): Promise<void> {
    await (await db()).clear('entries')
  }
}

export function createStore(): EntryStore {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB unavailable; pass a store explicitly')
  }
  return new IndexedDBStore()
}
