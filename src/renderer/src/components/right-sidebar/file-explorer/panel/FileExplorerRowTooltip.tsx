import React, { useEffect, useRef, useState } from 'react'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import { FilePathCursorTooltip } from '@/components/file-actions/file-path-cursor-tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { TreeNode } from '../tree/file-explorer-types'
import {
  formatFileExplorerHoverStat,
  getFileExplorerHoverDisplayPath,
  type FileExplorerHoverStat
} from './file-explorer-hover-stat'
import type { FileExplorerHoverStatLoader } from './use-file-explorer-hover-stat'

type LoadedHoverStat = {
  path: string
  stat: FileExplorerHoverStat
}

export function FileExplorerRowTooltip({
  node,
  hoveredSegment,
  hoverStat,
  disabled = false,
  children
}: {
  node: TreeNode
  hoveredSegment?: TreeNode | null
  hoverStat?: FileExplorerHoverStatLoader
  disabled?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [isOpen, setIsOpen] = useState(false)
  const [loaded, setLoaded] = useState<LoadedHoverStat | null>(null)
  const [openedAt, setOpenedAt] = useState(0)
  const openPathRef = useRef<string | null>(null)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    return () => {
      openPathRef.current = null
      requestSeqRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (!isOpen || node.isDirectory || !hoverStat) {
      return
    }
    const requestedPath = node.path
    const targetKey = normalizeRuntimePathForComparison(requestedPath)
    const owner = node.operationOwner
    const outsideProject = node.outsideProject === true
    return hoverStat.subscribeInvalidation((invalidatedKey) => {
      if (invalidatedKey !== null && invalidatedKey !== targetKey) {
        return
      }
      const seq = ++requestSeqRef.current
      void hoverStat.load(requestedPath, { owner, outsideProject }).then((stat) => {
        if (openPathRef.current !== requestedPath || requestSeqRef.current !== seq) {
          return
        }
        if (stat) {
          setLoaded({ path: requestedPath, stat })
          setOpenedAt(Date.now())
        } else {
          setLoaded((prev) => (prev?.path === requestedPath ? null : prev))
        }
      })
    })
  }, [isOpen, node.isDirectory, node.path, node.operationOwner, node.outsideProject, hoverStat])

  const targetNode =
    hoveredSegment && node.compactSegments?.some((segment) => segment.path === hoveredSegment.path)
      ? hoveredSegment
      : node
  const displayPath = getFileExplorerHoverDisplayPath(targetNode)
  const activeStat = !node.isDirectory && loaded?.path === node.path ? loaded.stat : null
  const formattedStat =
    activeStat && openedAt > 0
      ? formatFileExplorerHoverStat(activeStat, { now: openedAt, intlLocale, t })
      : null

  const handleOpenChange = (open: boolean): void => {
    setIsOpen(open)
    if (!open) {
      openPathRef.current = null
      requestSeqRef.current += 1
      return
    }
    const now = Date.now()
    setOpenedAt(now)
    if (node.isDirectory || !hoverStat) {
      openPathRef.current = null
      return
    }
    const requestedPath = node.path
    openPathRef.current = requestedPath
    const cached = hoverStat.get(requestedPath, now)
    if (cached) {
      requestSeqRef.current += 1
      setLoaded({ path: requestedPath, stat: cached })
      return
    }
    setLoaded((prev) => (prev?.path === requestedPath ? null : prev))
    const seq = ++requestSeqRef.current
    void hoverStat
      .load(requestedPath, {
        owner: node.operationOwner,
        outsideProject: node.outsideProject === true
      })
      .then((stat) => {
        if (openPathRef.current !== requestedPath || requestSeqRef.current !== seq) {
          return
        }
        if (stat) {
          setLoaded({ path: requestedPath, stat })
          setOpenedAt(Date.now())
        }
      })
  }

  const content = formattedStat ? (
    <div className="flex flex-col gap-0.5">
      <div>{displayPath}</div>
      <div className="text-muted-foreground">{formattedStat.sizeLabel}</div>
      {formattedStat.modifiedLabel ? (
        <div className="text-muted-foreground">{formattedStat.modifiedLabel}</div>
      ) : null}
    </div>
  ) : undefined

  return (
    <FilePathCursorTooltip
      path={displayPath}
      content={content}
      disabled={disabled}
      openOnFocus={false}
      onOpenChange={handleOpenChange}
    >
      {children}
    </FilePathCursorTooltip>
  )
}
