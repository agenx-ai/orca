import { pathSpellingMatcher } from '../../../../../../shared/git/status/git-path-decoration'
import { lazyWorktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { useMemo, useRef } from 'react'
import type { ArtifactRequestSource } from '@/components/artifacts/artifact-publish-flow'
import { Eye, FileText, ListTree } from 'lucide-react'
import { useAppStoreEntry, useAppStoreKey } from '@/store/use-app-store-keys'
import { useVisibleWorktreeDiffComments } from '../../../diff-comments/use-visible-worktree-diff-comments'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import EditorViewToggle, {
  CSV_VIEW_MODE_METADATA,
  CUSTOM_EDITOR_SOURCE_METADATA,
  NOTEBOOK_VIEW_MODE_METADATA,
  SVG_VIEW_MODE_METADATA
} from '../../view-mode/EditorViewToggle'
import type { CustomEditorToggleValue, EditorToggleValue } from '../../view-mode/EditorViewToggle'
import { MarkdownDefaultViewContextMenu } from '../../view-mode/MarkdownDefaultViewContextMenu'
import type { EditorHeaderOpenFileState } from './editor-header'
import { DiffNotesSendMenu } from '../../diff/review/DiffNotesSendMenu'
import { SendNotesSlot } from '../../review-note-delivery/SendNotesButton'
import { useClearNotesConfirm } from '../../review-note-delivery/notes-copy-clear'
import { EditorPanelActionsMenu } from './EditorPanelActionsMenu'
import { EditorFileLocationMenuItems } from './EditorFileLocationMenuItems'
import { useTranslate } from '@/i18n/use-translate'
import { EditorPanelHeaderPath } from './EditorPanelHeaderPath'
import { useDiffNavigation } from '../../diff/review/diff-navigation-context'
import { EditorDiffNavigationControls } from './EditorDiffNavigationControls'
import { EditorDiffGitActions } from '../../git-actions/EditorHeaderGitActions'
import {
  EditorDiffRevisionControls,
  EditorEditGitActions
} from '../../revision-history/EditorRevisionNavigation'
import { isLinkedWorktreeGitSelector } from '../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import { ArtifactPublishButton } from '@/components/artifacts/ArtifactPublishButton'
import { editorArtifactSourceKey } from '../editor-artifact-upload'
import { useEditorHeaderReloadControls } from '../../external-changes/reload-from-disk/EditorHeaderReloadControls'
import type { EditorReloadUi } from '../../external-changes/reload-from-disk/editor-reload-from-disk-feedback'
import { appStoreActions } from '@/store/actions'

const NO_CUSTOM_EDITOR_TITLES: Readonly<Record<CustomEditorToggleValue, string>> = {}

type EditorPanelHeaderProps = {
  activeFile: OpenFile
  viewStateId?: string
  copiedPathVisible: boolean
  isSingleDiff: boolean
  isDiffSurface: boolean
  isMarkdown: boolean
  isCsv: boolean
  isNotebook: boolean
  isSvg?: boolean
  /** Titles of the file's plugin editors, by toggle value; empty when none apply. */
  customEditorTitles?: Readonly<Record<CustomEditorToggleValue, string>>
  hasEditorToggle: boolean
  availableEditorToggleModes: readonly EditorToggleValue[]
  effectiveToggleValue: EditorToggleValue
  canOpenPreview: boolean
  canShowMarkdownPreview: boolean
  canShowMarkdownTableOfContents: boolean
  isMarkdownTableOfContentsDisabled: boolean
  shouldShowMarkdownExportAction: boolean
  canExportMarkdownToPdf: boolean
  showMarkdownTableOfContents: boolean
  canShowMarkdownFrontmatterToggle: boolean
  markdownFrontmatterVisible: boolean
  sideBySide: boolean
  openFileState: EditorHeaderOpenFileState
  onCopyPath: () => void
  onOpenDiffTargetFile: (preferredMarkdownViewMode?: 'rich' | 'source', revealLine?: number) => void
  onOpenPreview: () => void
  onOpenMarkdownPreview: () => void
  onToggleSideBySide: () => void
  onEditorToggleChange: (next: EditorToggleValue) => void
  onToggleMarkdownTableOfContents: () => void
  onToggleMarkdownFrontmatter: () => void
  onExportMarkdownToPdf: () => void
  createArtifactRequest?: ArtifactRequestSource
  /** Reload from Disk; absent where the panel can't reload (e.g. fixtures without a panel). */
  onReloadFromDisk?: (ui?: EditorReloadUi) => void
  /** Monaco shows the file's source (see `isMonacoSourceView`). */
  monacoSourceView?: boolean
}

export function EditorPanelHeader({
  activeFile,
  viewStateId: providedViewStateId,
  copiedPathVisible,
  isSingleDiff,
  isDiffSurface,
  isMarkdown,
  isCsv,
  isNotebook,
  isSvg = false,
  customEditorTitles = NO_CUSTOM_EDITOR_TITLES,
  hasEditorToggle,
  availableEditorToggleModes,
  effectiveToggleValue,
  canOpenPreview,
  canShowMarkdownPreview,
  canShowMarkdownTableOfContents,
  isMarkdownTableOfContentsDisabled,
  shouldShowMarkdownExportAction,
  canExportMarkdownToPdf,
  showMarkdownTableOfContents,
  canShowMarkdownFrontmatterToggle,
  markdownFrontmatterVisible,
  sideBySide,
  openFileState,
  onCopyPath,
  onOpenDiffTargetFile,
  onOpenPreview,
  onOpenMarkdownPreview,
  onToggleSideBySide,
  onEditorToggleChange,
  onToggleMarkdownTableOfContents,
  onToggleMarkdownFrontmatter,
  onExportMarkdownToPdf,
  createArtifactRequest,
  onReloadFromDisk,
  monacoSourceView = false
}: EditorPanelHeaderProps): React.JSX.Element {
  const viewStateId = providedViewStateId === undefined ? activeFile.id : providedViewStateId
  const t = useTranslate()
  const headerRef = useRef<HTMLDivElement>(null)
  const reloadControls = useEditorHeaderReloadControls(activeFile, headerRef, onReloadFromDisk)
  const { owner: commentOwner, comments: diffComments } = useVisibleWorktreeDiffComments(
    activeFile.worktreeId,
    activeFile
  )
  const activeGroupId = useAppStoreEntry('activeGroupIdByWorktree', activeFile.worktreeId)
  const clearNotes = useClearNotesConfirm()
  const hasUnsentFileNotes = useMemo(() => {
    const matchesPath = pathSpellingMatcher(
      activeFile.relativePath,
      lazyWorktreeHostFoldsUnicodeSpellings(activeFile.worktreeId)
    )
    return diffComments.some((comment) => !comment.sentAt && matchesPath(comment.filePath))
  }, [activeFile.relativePath, activeFile.worktreeId, diffComments])
  const diffWordWrap = useAppStoreKey('settings', (settings) => settings?.diffWordWrap === true)
  const diffShowWhitespace = useAppStoreKey(
    'settings',
    (settings) => settings?.diffShowWhitespace === true
  )
  const editorWordWrap = useAppStoreKey(
    'settings',
    (settings) => settings?.editorWordWrap !== false
  )
  const updateSettings = appStoreActions.updateSettings
  const { getModifiedVisibleLine } = useDiffNavigation()

  // Why: Markdown edit tabs expose the default view on right-click; other files keep a plain switcher.
  const canSetMarkdownDefaultView = isMarkdown && activeFile.mode === 'edit'
  const isHistoryDiff =
    activeFile.diffSource === 'commit' || activeFile.diffSource === 'ref-worktree'
  const editorViewToggle = (
    <EditorViewToggle
      value={effectiveToggleValue}
      modes={availableEditorToggleModes}
      onChange={onEditorToggleChange}
      metadataOverride={
        isCsv
          ? CSV_VIEW_MODE_METADATA
          : isNotebook
            ? NOTEBOOK_VIEW_MODE_METADATA
            : isSvg
              ? SVG_VIEW_MODE_METADATA
              : Object.keys(customEditorTitles).length > 0
                ? CUSTOM_EDITOR_SOURCE_METADATA
                : undefined
      }
      customEditorTitles={customEditorTitles}
    />
  )

  return (
    <div className="editor-header" ref={headerRef}>
      <EditorPanelHeaderPath
        activeFile={activeFile}
        viewStateId={viewStateId}
        copiedPathVisible={copiedPathVisible}
        canShowMarkdownPreview={canShowMarkdownPreview}
        onCopyPath={onCopyPath}
        onOpenMarkdownPreview={onOpenMarkdownPreview}
      />
      {isSingleDiff && (
        <SendNotesSlot className="ml-1">
          {/* Mount the menu only for a file with unsent notes; most diff headers have none. */}
          {hasUnsentFileNotes ? (
            <DiffNotesSendMenu
              owner={commentOwner}
              worktreeId={activeFile.worktreeId}
              groupId={activeGroupId ?? activeFile.worktreeId}
              comments={diffComments}
              filePath={activeFile.relativePath}
              showFileScope
              align="start"
              batch={{ size: 'sm' }}
              requestClear={clearNotes.requestClear}
            />
          ) : null}
        </SendNotesSlot>
      )}
      {clearNotes.dialog}
      {reloadControls.headerControls}
      {canOpenPreview && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
                onClick={onOpenPreview}
                aria-label={t('auto.components.editor.EditorViewToggle.0d193dc03c', 'Preview')}
              >
                <Eye size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('auto.components.editor.EditorViewToggle.0d193dc03c', 'Preview')}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {isSingleDiff && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
                onClick={() => {
                  if (isHistoryDiff) {
                    const revealLine = getModifiedVisibleLine()
                    onOpenDiffTargetFile(
                      isMarkdown ? (revealLine ? 'source' : 'rich') : undefined,
                      revealLine
                    )
                    return
                  }
                  if (isMarkdown) {
                    onOpenDiffTargetFile('rich')
                  } else {
                    onOpenDiffTargetFile(undefined, getModifiedVisibleLine())
                  }
                }}
                aria-label={t('auto.components.editor.EditorPanelHeader.a10d9b8337', 'Open file')}
                disabled={!openFileState.canOpen}
              >
                <FileText size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {openFileState.canOpen
                ? isMarkdown && !isHistoryDiff
                  ? t(
                      'auto.components.editor.EditorPanelHeader.f0fd4174b5',
                      'Open file tab to use rich markdown editing'
                    )
                  : t('auto.components.editor.EditorPanelHeader.9b80bbe1de', 'Open file tab')
                : openFileState.externalWorktreeReadOnly
                  ? t(
                      'auto.components.editor.EditorPanelHeader.externalWorktreeReadOnly',
                      'External worktrees are read-only'
                    )
                  : openFileState.missingInWorktree
                    ? t(
                        'auto.components.editor.EditorPanelHeader.missingInWorktree',
                        'This file no longer exists in the working tree'
                      )
                    : t(
                        'auto.components.editor.EditorPanelHeader.c98ce191da',
                        'This diff has no modified-side file to open'
                      )}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {isSingleDiff &&
        !isLinkedWorktreeGitSelector(activeFile.worktreeId) &&
        (activeFile.diffSource === 'staged' || activeFile.diffSource === 'unstaged') && (
          <EditorDiffGitActions file={activeFile} />
        )}
      {activeFile.mode === 'edit' && !isDiffSurface && !activeFile.isUntitled && (
        <EditorEditGitActions
          file={activeFile}
          viewStateId={viewStateId}
          sourceView={monacoSourceView}
        />
      )}
      {isSingleDiff &&
        (activeFile.diffSource === 'commit' ||
          activeFile.diffSource === 'staged' ||
          activeFile.diffSource === 'unstaged') && (
          <EditorDiffRevisionControls file={activeFile} viewStateId={viewStateId} />
        )}
      {isDiffSurface && (
        <EditorDiffNavigationControls
          sideBySide={sideBySide}
          onToggleSideBySide={onToggleSideBySide}
        />
      )}
      {hasEditorToggle &&
        !activeFile.csvPreviewOnly &&
        (canSetMarkdownDefaultView ? (
          <MarkdownDefaultViewContextMenu onSelectView={onEditorToggleChange}>
            {editorViewToggle}
          </MarkdownDefaultViewContextMenu>
        ) : (
          editorViewToggle
        ))}
      {canShowMarkdownTableOfContents && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`p-1 rounded hover:bg-accent hover:text-foreground transition-colors flex-shrink-0 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground ${
                  showMarkdownTableOfContents && !isMarkdownTableOfContentsDisabled
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground'
                }`}
                onClick={onToggleMarkdownTableOfContents}
                disabled={isMarkdownTableOfContentsDisabled}
                aria-label={t(
                  'auto.components.editor.EditorPanelHeader.5447c4f68f',
                  'Table of Contents'
                )}
                aria-pressed={showMarkdownTableOfContents}
              >
                <ListTree size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {isMarkdownTableOfContentsDisabled
                ? t(
                    'auto.components.editor.EditorPanelHeader.146cb5473c',
                    'Table of Contents is available in rich or preview mode'
                  )
                : t('auto.components.editor.EditorPanelHeader.5447c4f68f', 'Table of Contents')}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {!isDiffSurface && createArtifactRequest ? (
        <ArtifactPublishButton
          sourceKey={editorArtifactSourceKey(activeFile)}
          className="size-6 [&_svg]:size-3.5!"
          createRequest={createArtifactRequest}
        />
      ) : null}
      <EditorPanelActionsMenu
        fileLocationActions={
          activeFile.mode === 'edit' ||
          activeFile.mode === 'markdown-preview' ||
          (isSingleDiff && openFileState.canOpen) ? (
            <EditorFileLocationMenuItems file={activeFile} onCopyPath={onCopyPath} />
          ) : undefined
        }
        reloadAction={reloadControls.menuItem}
        isDiffSurface={isDiffSurface}
        diffWordWrap={diffWordWrap}
        diffShowWhitespace={diffShowWhitespace}
        editorWordWrap={editorWordWrap}
        shouldShowMarkdownExportAction={shouldShowMarkdownExportAction}
        canExportMarkdownToPdf={canExportMarkdownToPdf}
        canShowMarkdownFrontmatterToggle={canShowMarkdownFrontmatterToggle}
        markdownFrontmatterVisible={markdownFrontmatterVisible}
        onToggleDiffWordWrap={() => void updateSettings({ diffWordWrap: !diffWordWrap })}
        onToggleDiffWhitespace={() =>
          void updateSettings({ diffShowWhitespace: !diffShowWhitespace })
        }
        onToggleEditorWordWrap={() => void updateSettings({ editorWordWrap: !editorWordWrap })}
        onToggleMarkdownFrontmatter={onToggleMarkdownFrontmatter}
        onExportMarkdownToPdf={onExportMarkdownToPdf}
      />
    </div>
  )
}
