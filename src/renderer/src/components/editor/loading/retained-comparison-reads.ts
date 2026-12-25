import type { FileComparisonSide, OpenFile } from '@/store/slices/editor/types/open-file'
import type { FileContent } from './editor-panel-content-types'

type ComparisonSideRead = {
  request: { side: FileComparisonSide; id?: string; filePath?: string; recordId?: string }
  attempt: number
  content: FileContent
  signature: string
}

// A lost source may be revisited after its comparison surface unmounted.
export const retainedComparisonReads = new WeakMap<FileComparisonSide, ComparisonSideRead>()

export function retainedComparisonText(
  side: FileComparisonSide,
  file: OpenFile
): string | undefined {
  if (file.comparisonLostText !== undefined) {
    return file.comparisonLostText
  }
  const read = retainedComparisonReads.get(side)
  if (
    read?.request.id === file.id &&
    read.request.filePath === file.filePath &&
    !read.content.loadError &&
    !read.content.isBinary &&
    !read.content.csvPreview
  ) {
    return read.content.content
  }
  return undefined
}
