import { translate } from '@/i18n/i18n'
import { getRuntimeGitBlame } from '@/runtime/source-control/git/runtime-git-blame-client'
import type { GitRevisionFile } from '@/store/slices/editor/types/open-file'
import type { FileContent } from './editor-panel-content-types'

/**
 * The file as committed at the revision, read through its blame: the raw blob, never a textconv
 * view, so the text and the inline blame share line coordinates. The host caches and dedupes the
 * blame, so the editor's own blame read of the same revision reuses this one.
 */
export async function readGitRevisionFileContent({
  oid,
  path,
  git
}: GitRevisionFile): Promise<FileContent> {
  const blame = await getRuntimeGitBlame(git, path, undefined, false, oid)
  if (blame.kind === 'ready') {
    return { content: blame.headText, isBinary: false }
  }
  return {
    content: '',
    isBinary: false,
    loadError:
      blame.kind === 'too-large'
        ? translate('editor.gitRevision.tooLarge', 'This revision is too large to open')
        : translate('editor.gitRevision.readFailed', 'Could not read the file at this revision')
  }
}
