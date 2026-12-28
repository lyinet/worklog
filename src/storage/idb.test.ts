import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDB } from 'idb'
import { IndexedDBStore } from './idb'

const transaction = vi.hoisted(() => vi.fn())
vi.mock('idb', () => ({ openDB: vi.fn(async () => ({ transaction })) }))

const store = new IndexedDBStore()
const original = { id: 'a', text: '本机', tags: [], createdAt: 1, updatedAt: 2 }
const next = { ...original, text: '更新', updatedAt: 3 }
const added = { ...original, id: 'b' }

function mockTransaction() {
  const tx = {
    store: {
      getAll: vi.fn(async () => [original, added]),
      put: vi.fn(async () => original.id),
      delete: vi.fn(async () => undefined),
    },
    abort: vi.fn(),
    done: Promise.resolve(),
  }
  transaction.mockReturnValue(tx)
  return tx
}

describe('IndexedDBStore 批量读写', () => {
  beforeEach(() => { transaction.mockReset() })

  it('putMany 空批次不启事务，非空按顺序写入同一事务，无需全量读取', async () => {
    const tx = mockTransaction()
    await store.putMany([])
    expect(transaction).not.toHaveBeenCalled()
    await store.putMany([original, next])
    expect(openDB).toHaveBeenCalledWith('worklog', 1, expect.any(Object))
    expect(transaction).toHaveBeenCalledExactlyOnceWith('entries', 'readwrite')
    expect(tx.store.getAll).not.toHaveBeenCalled()
    expect(tx.store.put.mock.calls).toEqual([[original], [next]])
    expect(tx.abort).not.toHaveBeenCalled()
  })

  it('在同一事务读取、计算、恢复和移除，提交后返回实际计划', async () => {
    const tx = mockTransaction()
    const changes = { writes: [next], deletes: ['b'], skippedModified: 0 }
    const plan = vi.fn(() => changes)
    expect(await store.applyChanges(plan)).toBe(changes)
    expect(transaction).toHaveBeenCalledExactlyOnceWith('entries', 'readwrite')
    expect(plan).toHaveBeenCalledExactlyOnceWith([original, added])
    expect(tx.store.put).toHaveBeenCalledExactlyOnceWith(next)
    expect(tx.store.delete).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('第二条写入同步抛错时中止整个批次', async () => {
    const tx = mockTransaction()
    const error = new Error('无法克隆')
    tx.store.put.mockResolvedValueOnce('a').mockImplementationOnce(() => { throw error })
    await expect(store.putMany([original, added])).rejects.toBe(error)
    expect(tx.abort).toHaveBeenCalledTimes(1)
  })

  it('异步请求失败时等待事务回滚，已中止的事务不会掩盖请求错误', async () => {
    const tx = mockTransaction()
    const error = new Error('写入失败')
    let finishRollback!: () => void
    tx.done = new Promise<void>((_, reject) => {
      finishRollback = () => reject(new Error('回滚完成'))
    })
    tx.store.put.mockRejectedValueOnce(error)
    tx.abort.mockImplementation(() => { throw new Error('事务已中止') })
    const failed = vi.fn()
    const writing = store.putMany([original]).catch(failed)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(failed).not.toHaveBeenCalled()
    finishRollback()
    await writing
    expect(failed).toHaveBeenCalledExactlyOnceWith(error)
  })
})
