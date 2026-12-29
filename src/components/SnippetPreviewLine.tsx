export function SnippetPreviewLine({ text }: { text: string | null }) {
  if (text === null) return null

  return (
    <p
      data-testid="snippet-preview"
      className="mb-2 min-w-0 pl-1 text-[12px] text-[#7a7a80] [overflow-wrap:anywhere]"
    >
      {text}
    </p>
  )
}
