import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Entry } from '../domain/types'
import type { EntryStore } from './types'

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
    const tx = (await db()).transaction('entries', 'readwrite')
    const writes: Promise<string>[] = []
    try {
      for (const entry of entries) writes.push(tx.store.put(entry))
    } catch (cause) {
      // 例如结构化克隆同步抛错时，先前排入的请求不会自动回滚。
      tx.abort()
      await Promise.allSettled([...writes, tx.done])
      throw cause
    }
    await Promise.all([...writes, tx.done])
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
