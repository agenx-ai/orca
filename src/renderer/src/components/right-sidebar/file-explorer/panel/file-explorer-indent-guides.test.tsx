// @vitest-environment happy-dom

import { Virtualizer, type VirtualItem } from '@tanstack/react-virtual'
import { cleanup, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createFileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerVirtualRows } from './FileExplorerVirtualRows'

vi.mock('../../../file-actions/OpenInContextSubmenu', () => ({
  OpenInContextSubmenu: () => null
}))

const ROW_HEIGHT = 26
const GUIDE_CLASS = 'w-px'
const ACTIVE_GUIDE_CLASSES = ['bg-muted-foreground/60', 'opacity-100']
const HOVER_GUIDE_CLASSES = ['bg-border', 'opacity-0', 'group-hover/file-explorer-rows:opacity-100']

function makeNode(
  path: string,
  name: string,
  relativePath: string,
  isDirectory: boolean,
  depth: number
): TreeNode {
  return { path, name, relativePath, isDirectory, depth }
}

const srcFolder = makeNode('/repo/src', 'src', 'src', true, 0)
const componentsFolder = makeNode('/repo/src/components', 'components', 'src/components', true, 1)
const uiFolder = makeNode('/repo/src/components/ui', 'ui', 'src/components/ui', true, 2)
const modalFile = makeNode(
  '/repo/src/components/ui/Modal.tsx',
  'Modal.tsx',
  'src/components/ui/Modal.tsx',
  false,
  3
)
const indexFile = makeNode('/repo/src/index.ts', 'index.ts', 'src/index.ts', false, 1)
const readmeFile = makeNode('/repo/README.md', 'README.md', 'README.md', false, 0)

const ROWS: TreeNode[] = [srcFolder, componentsFolder, uiFolder, modalFile, indexFile, readmeFile]
const EXPANDED = new Set([srcFolder.path, componentsFolder.path, uiFolder.path])

function createVirtualizer(rowCount: number): Virtualizer<HTMLDivElement, Element> {
  const items: VirtualItem[] = Array.from({ length: rowCount }, (_, index) => ({
    key: index,
    index,
    start: index * ROW_HEIGHT,
    end: (index + 1) * ROW_HEIGHT,
    size: ROW_HEIGHT,
    lane: 0
  }))
  const base = new Virtualizer<HTMLDivElement, Element>({
    count: rowCount,
    getScrollElement: () => null,
    estimateSize: () => ROW_HEIGHT,
    scrollToFn: () => undefined,
    observeElementRect: () => undefined,
    observeElementOffset: () => undefined
  })
  return Object.assign(base, {
    getTotalSize: () => rowCount * ROW_HEIGHT,
    getVirtualItems: () => items,
    measureElement: () => undefined
  })
}

type VirtualRowsProps = React.ComponentProps<typeof FileExplorerVirtualRows>

function makeRowsProps(activePath: string | null): VirtualRowsProps {
  const rowProjection = createFileExplorerRowProjection(ROWS)
  return {
    virtualizer: createVirtualizer(ROWS.length),
    inlineInputIndex: -1,
    rowProjection,
    displayDepthOffset: 0,
    inlineInput: null,
    handleInlineSubmit: vi.fn(),
    dismissInlineInput: vi.fn(),
    folderStatusByRelativePath: new Map(),
    statusByRelativePath: new Map(),
    ignoredByRelativePath: new Set(),
    expanded: EXPANDED,
    loadingDirPaths: new Set(),
    selectedPaths: new Set(),
    activePath,
    activeFileId: null,
    flashingPath: null,
    deleteShortcutLabel: 'Del',
    onClick: vi.fn(),
    onDoubleClick: vi.fn(),
    onViewFile: vi.fn(),
    onContextMenuSelect: vi.fn(),
    onSelectPath: vi.fn(),
    onCopyPaths: vi.fn(),
    onCut: vi.fn(),
    onCopy: vi.fn(),
    onPaste: vi.fn(),
    canPaste: false,
    onStartNew: vi.fn(),
    onStartRename: vi.fn(),
    onDuplicate: vi.fn(),
    onAddFolderAsProject: vi.fn(),
    canAddFolderAsProject: () => false,
    onOpenInTerminal: vi.fn(),
    onRequestDelete: vi.fn(),
    onCollapseFolderSubtree: vi.fn(),
    onFindInFolder: vi.fn(),
    onMoveDrop: vi.fn(),
    onDragTargetChange: vi.fn(),
    onDragSourceChange: vi.fn(),
    onDragExpandDir: vi.fn(),
    onNativeDragTargetChange: vi.fn(),
    onNativeDragExpandDir: vi.fn(),
    dropTargetDir: null,
    dragSourcePath: null,
    nativeDropTargetDir: null
  }
}

function renderRows(activePath: string | null) {
  const props = makeRowsProps(activePath)
  const view = render(
    <TooltipProvider>
      <FileExplorerVirtualRows {...props} />
    </TooltipProvider>
  )
  return { ...view, props }
}

function rowButton(path: string): HTMLButtonElement {
  const button = screen.getByRole('button', { name: new RegExp(`^${path.split('/').pop()}`) })
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected file explorer row button for ${path}`)
  }
  return button
}

function guideSpans(button: HTMLButtonElement): HTMLSpanElement[] {
  return Array.from(button.children).filter(
    (element): element is HTMLSpanElement =>
      element instanceof HTMLSpanElement && element.classList.contains(GUIDE_CLASS)
  )
}

function isActiveGuide(span: HTMLSpanElement): boolean {
  return ACTIVE_GUIDE_CLASSES.every((className) => span.classList.contains(className))
}

function isHoverRevealedGuide(span: HTMLSpanElement): boolean {
  return HOVER_GUIDE_CLASSES.every((className) => span.classList.contains(className))
}

describe('FileExplorerVirtualRows indent guides', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders one hover-revealed guide span per ancestor level with its column offset and no active guide without an active path', () => {
    const { container } = renderRows(null)
    const tree = container.querySelector('.group\\/file-explorer-rows')
    expect(tree).not.toBeNull()
    expect(tree?.className).toContain('group/file-explorer-rows')

    // Guides only exist under ancestor levels; the leaf at depth 0 has none.
    expect(guideSpans(rowButton(srcFolder.path))).toHaveLength(0)
    expect(guideSpans(rowButton(readmeFile.path))).toHaveLength(0)
    expect(guideSpans(rowButton(componentsFolder.path))).toHaveLength(1)
    expect(guideSpans(rowButton(indexFile.path))).toHaveLength(1)
    expect(guideSpans(rowButton(uiFolder.path))).toHaveLength(2)
    expect(guideSpans(rowButton(modalFile.path))).toHaveLength(3)

    const modalGuides = guideSpans(rowButton(modalFile.path))
    expect(modalGuides.map((span) => span.style.left)).toEqual(['14px', '30px', '46px'])
    for (const span of modalGuides) {
      expect(isHoverRevealedGuide(span)).toBe(true)
      expect(isActiveGuide(span)).toBe(false)
    }
  })

  it('moves the active guide when the active path changes depth and clears it without an active path', () => {
    const first = renderRows(modalFile.path)

    // The active file's parent folder (ui, depth 2) owns the highlighted level.
    const modalGuidesWhenDeep = guideSpans(rowButton(modalFile.path))
    expect(modalGuidesWhenDeep).toHaveLength(3)
    expect(isActiveGuide(modalGuidesWhenDeep[2])).toBe(true)
    expect(isHoverRevealedGuide(modalGuidesWhenDeep[2])).toBe(false)
    expect(isHoverRevealedGuide(modalGuidesWhenDeep[0])).toBe(true)
    expect(isHoverRevealedGuide(modalGuidesWhenDeep[1])).toBe(true)
    // The owning folder row itself does not highlight its own guide.
    expect(guideSpans(rowButton(uiFolder.path)).some(isActiveGuide)).toBe(false)
    // A sibling branch outside the owner keeps hover-only guides.
    expect(isActiveGuide(guideSpans(rowButton(indexFile.path))[0])).toBe(false)

    // Moving the active row up to depth 1 moves the active guide to level 0.
    first.rerender(
      <TooltipProvider>
        <FileExplorerVirtualRows {...first.props} activePath={indexFile.path} />
      </TooltipProvider>
    )
    const modalGuidesWhenShallow = guideSpans(rowButton(modalFile.path))
    expect(isActiveGuide(modalGuidesWhenShallow[0])).toBe(true)
    expect(isHoverRevealedGuide(modalGuidesWhenShallow[0])).toBe(false)
    expect(isActiveGuide(modalGuidesWhenShallow[2])).toBe(false)
    expect(isHoverRevealedGuide(modalGuidesWhenShallow[2])).toBe(true)
    expect(isActiveGuide(guideSpans(rowButton(indexFile.path))[0])).toBe(true)
    expect(isActiveGuide(guideSpans(rowButton(componentsFolder.path))[0])).toBe(true)

    // Without an active row every guide is hover-only again.
    first.rerender(
      <TooltipProvider>
        <FileExplorerVirtualRows {...first.props} activePath={null} />
      </TooltipProvider>
    )
    for (const row of [componentsFolder, uiFolder, modalFile, indexFile]) {
      const spans = guideSpans(rowButton(row.path))
      expect(spans.some(isActiveGuide)).toBe(false)
      expect(spans.every(isHoverRevealedGuide)).toBe(true)
    }
  })
})
