import { MAX_SNIPPETS, MAX_SNIPPET_BODY_LENGTH, type SnippetError } from '../domain/snippets'

export function snippetErrorMessage(error?: SnippetError): string {
  switch (error) {
    case 'empty-body': return '片段内容不能为空'
    case 'body-too-long': return `片段内容不能超过 ${MAX_SNIPPET_BODY_LENGTH} 字`
    case 'limit-reached': return `最多保存 ${MAX_SNIPPETS} 个片段`
    case 'duplicate-body': return '已有相同内容的片段'
    case 'edit-conflict': return '这个片段已变化，请取消后重新编辑'
    case 'undo-edit-conflict': return '这个片段已变化，无法撤销'
    case 'restore-limit-reached': return `最多保存 ${MAX_SNIPPETS} 个片段，无法恢复`
    case 'restore-duplicate': return '已有相同片段，无法恢复'
    case 'not-found': return '片段已不存在'
    case 'storage-read-failed': return '读取常用片段失败，请检查本地数据'
    case 'storage-failed': return '保存失败，请检查设备存储'
    case 'invalid-input': return '片段内容无效'
    default: return '保存失败，请重试'
  }
}
