import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../shared/git/history/git-history-types'
import type { GitHistoryCommitFilesState } from './git-history-commit-files'

/**
 * Expanded commits and their file lists. A commit's files load on its first expand (again after a
 * failure); commits a new `result` no longer lists drop their expansion and files.
 */
export function useGitHistoryCommitFiles(
  result: GitHistoryResult | null | undefined,
  onLoadCommitFiles: ((item: GitHistoryItem) => Promise<GitBranchChangeEntry[]>) | undefined
): {
  expanded: ReadonlySet<string>
  filesByCommit: Readonly<Record<string, GitHistoryCommitFilesState>>
  loadCommitFiles: (item: GitHistoryItem) => void
  handleToggleExpand: (item: GitHistoryItem) => void
} {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [filesByCommit, setFilesByCommit] = useState<Record<string, GitHistoryCommitFilesState>>({})
  const loadedCommitsRef = useRef(new Set<string>())
  const [previousResult, setPreviousResult] = useState(result)
  if (result !== previousResult) {
    setPreviousResult(result)
    const ids = new Set(result?.items.map((item) => item.id))
    setExpanded(new Set([...expanded].filter((id) => ids.has(id))))
    setFilesByCommit(
      Object.fromEntries(Object.entries(filesByCommit).filter(([id]) => ids.has(id)))
    )
  }
  useEffect(() => {
    const ids = new Set(result?.items.map((item) => item.id))
    loadedCommitsRef.current = new Set([...loadedCommitsRef.current].filter((id) => ids.has(id)))
  }, [result])

  const loadCommitFiles = useCallback(
    (item: GitHistoryItem): void => {
      const id = item.id
      if (!onLoadCommitFiles || loadedCommitsRef.current.has(id)) {
        return
      }
      loadedCommitsRef.current.add(id)
      setFilesByCommit((prev) => ({ ...prev, [id]: { status: 'loading' } }))
      onLoadCommitFiles(item)
        .then((entries) => {
          setFilesByCommit((prev) => ({ ...prev, [id]: { status: 'ready', entries } }))
        })
        .catch((error: unknown) => {
          loadedCommitsRef.current.delete(id)
          setFilesByCommit((prev) => ({
            ...prev,
            [id]: {
              status: 'error',
              error:
                error instanceof Error
                  ? error.message
                  : translate(
                      'auto.components.right.sidebar.GitHistoryPanel.6d1e0a7c3b',
                      'Failed to load commit files'
                    )
            }
          }))
        })
    },
    [onLoadCommitFiles]
  )

  const handleToggleExpand = useCallback(
    (item: GitHistoryItem): void => {
      const willExpand = !expanded.has(item.id)
      setExpanded((prev) => {
        const next = new Set(prev)
        if (willExpand) {
          next.add(item.id)
        } else {
          next.delete(item.id)
        }
        return next
      })
      if (willExpand) {
        loadCommitFiles(item)
      }
    },
    [expanded, loadCommitFiles]
  )

  return { expanded, filesByCommit, loadCommitFiles, handleToggleExpand }
}
