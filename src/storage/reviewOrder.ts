import type { ReviewOrder } from '../domain/types'

export const REVIEW_ORDER_STORAGE_KEY = 'worklog.reviewOrder.v1'

type ReviewOrderStorage = Pick<Storage, 'getItem' | 'setItem'>

export function parseReviewOrder(value: unknown): ReviewOrder {
  return value === 'oldest' ? 'oldest' : 'newest'
}

export function loadReviewOrder(storage?: ReviewOrderStorage): ReviewOrder {
  try {
    return parseReviewOrder((storage ?? globalThis.localStorage).getItem(REVIEW_ORDER_STORAGE_KEY))
  } catch {
    return 'newest'
  }
}

export function saveReviewOrder(order: ReviewOrder, storage?: ReviewOrderStorage): ReviewOrder {
  try {
    const target = storage ?? globalThis.localStorage
    target.setItem(REVIEW_ORDER_STORAGE_KEY, order)
  } catch {
    // 无法持久化时，本次会话仍使用用户选择的顺序。
  }
  return order
}
