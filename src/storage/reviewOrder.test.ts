import { describe, expect, it } from 'vitest'
import { loadReviewOrder, parseReviewOrder, saveReviewOrder } from './reviewOrder'

describe('回看顺序偏好', () => {
  it('首次读取默认从新到旧，切换后用独立的键保存并读回', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
    }
    expect(loadReviewOrder(storage)).toBe('newest')
    for (const order of ['oldest', 'newest'] as const) {
      expect(saveReviewOrder(order, storage)).toBe(order)
      expect([...values]).toEqual([['worklog.reviewOrder.v1', order]])
      expect(loadReviewOrder(storage)).toBe(order)
    }
  })

  it('只识别精确的字符串，损坏的值回退到从新到旧', () => {
    expect(parseReviewOrder('newest')).toBe('newest')
    expect(parseReviewOrder('oldest')).toBe('oldest')
    for (const value of [null, undefined, '', 'OLDest', ' oldest ', '"oldest"', ['oldest'], 1, false]) {
      expect(parseReviewOrder(value)).toBe('newest')
    }
    expect(loadReviewOrder({ getItem: () => '坏数据', setItem: () => {} })).toBe('newest')
  })

  it('读取抛错时回退到从新到旧，写入抛错时保留本次选择', () => {
    const fail = () => { throw new Error('存储不可用') }
    const storage = { getItem: fail, setItem: fail }
    expect(loadReviewOrder(storage)).toBe('newest')
    expect(saveReviewOrder('oldest', storage)).toBe('oldest')
  })

  it('localStorage 缺失或访问本身抛错时读取默认值，保存仍返回本次选择', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    try {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined })
      expect(loadReviewOrder()).toBe('newest')
      expect(saveReviewOrder('oldest')).toBe('oldest')
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() { throw new Error('禁止访问本地存储') },
      })
      expect(loadReviewOrder()).toBe('newest')
      expect(saveReviewOrder('oldest')).toBe('oldest')
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
})
