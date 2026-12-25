import { Suspense, type JSX, type Ref } from 'react'
import type { ArtifactRequestSource } from '@/components/artifacts/artifact-publish-flow'
import type { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditableMonacoProvider } from '../monaco/editable-monaco-context'
import { EditorContent } from '../EditorContent'
import { EditorPanelHeader } from './header/EditorPanelHeader'
import type { getEditorPanelRenderModel } from './editor-panel-render-model'
import type { DiffContent, FileContent } from '../loading/editor-panel-content-types'
import type { EditorToggleValue } from '../view-mode/EditorViewToggle'
import { shouldShowEditorPanelHeader } from './header/editor-header'
import { isMonacoSourceView } from '../revision-history/monaco-source-view'
import { useTranslate } from '@/i18n/use-translate'
import type { EditorReloadUi } from '../external-changes/reload-from-disk/editor-reload-from-disk-feedback'

type EditorPanelRenderModel = ReturnType<typeof getEditorPanelRenderModel>

type EditorPanelShellProps = {
  panelRef: Ref<HTMLDivElement>
  activeFile: OpenFile
  activeViewStateId: string | null | undefined
  isVisible: boolean
  model: EditorPanelRenderModel
  copiedPathVisible: boolean
  showMarkdownTableOfContents: boolean
  canShowMarkdownFrontmatterToggle: boolean
  markdownFrontmatterVisible: boolean
  sideBySide: boolean
  openFiles: OpenFile[]
  fileContents: Record<string, FileContent>
  diffContents: Record<string, DiffContent>
  editorDrafts: Record<string, string>
  pendingEditorReveal: ReturnType<typeof useAppStore.getState>['pendingEditorReveal']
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
  onContentChange: (content: string) => void
  onContentChangeForFile: (file: OpenFile, content: string) => void
  onDirtyStateHint: (dirty: boolean) => void
  onSave: (content: string) => Promise<boolean>
  onSaveForFile: (file: OpenFile, content: string) => Promise<boolean>
  onReloadContent: (file: OpenFile) => void
  onReloadFromDisk: (ui?: EditorReloadUi) => void
  onCloseMarkdownTableOfContents: () => void
  markdownAnnotationsEnabled: boolean
}

export function EditorPanelShell({
  panelRef,
  activeFile,
  activeViewStateId,
  isVisible,
  model,
  copiedPathVisible,
  showMarkdownTableOfContents,
  canShowMarkdownFrontmatterToggle,
  markdownFrontmatterVisible,
  sideBySide,
  openFiles,
  fileContents,
  diffContents,
  editorDrafts,
  pendingEditorReveal,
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
  onContentChange,
  onContentChangeForFile,
  onDirtyStateHint,
  onSave,
  onSaveForFile,
  onReloadContent,
  onReloadFromDisk,
  onCloseMarkdownTableOfContents,
  markdownAnnotationsEnabled
}: EditorPanelShellProps): JSX.Element {
  const panel = (
    <div ref={panelRef} className="flex flex-col flex-1 min-w-0 min-h-0">
      {shouldShowEditorPanelHeader(activeFile, model.isCombinedDiff) && (
        <EditorPanelHeader
          activeFile={activeFile}
          viewStateId={activeViewStateId ?? activeFile.id}
          copiedPathVisible={copiedPathVisible}
          isSingleDiff={model.isSingleDiff}
          isDiffSurface={model.isDiffSurface}
          isMarkdown={model.isMarkdown}
          isCsv={model.isCsv}
          isNotebook={model.isNotebook}
          isSvg={model.isSvg}
          customEditorTitles={model.customEditorTitles}
          hasEditorToggle={model.hasEditorToggle}
          availableEditorToggleModes={model.availableEditorToggleModes}
          effectiveToggleValue={model.effectiveToggleValue}
          canOpenPreview={model.canOpenPreview}
          canShowMarkdownPreview={model.canShowMarkdownPreview}
          canShowMarkdownTableOfContents={model.canShowMarkdownTableOfContents}
          isMarkdownTableOfContentsDisabled={model.isMarkdownTableOfContentsDisabled}
          shouldShowMarkdownExportAction={model.shouldShowMarkdownExportAction}
          canExportMarkdownToPdf={model.canExportMarkdownToPdf}
          showMarkdownTableOfContents={showMarkdownTableOfContents}
          canShowMarkdownFrontmatterToggle={canShowMarkdownFrontmatterToggle}
          markdownFrontmatterVisible={markdownFrontmatterVisible}
          sideBySide={sideBySide}
          openFileState={model.openFileState}
          onCopyPath={onCopyPath}
          onOpenDiffTargetFile={onOpenDiffTargetFile}
          onOpenPreview={onOpenPreview}
          onOpenMarkdownPreview={onOpenMarkdownPreview}
          onToggleSideBySide={onToggleSideBySide}
          onEditorToggleChange={onEditorToggleChange}
          onToggleMarkdownTableOfContents={onToggleMarkdownTableOfContents}
          onToggleMarkdownFrontmatter={onToggleMarkdownFrontmatter}
          onExportMarkdownToPdf={onExportMarkdownToPdf}
          createArtifactRequest={createArtifactRequest}
          onReloadFromDisk={onReloadFromDisk}
          monacoSourceView={isMonacoSourceView(activeFile, fileContents[activeFile.id], {
            toggle: model.effectiveToggleValue,
            isMarkdown: model.isMarkdown,
            markdownRenderMode: model.inlineMarkdownRenderState?.renderMode
          })}
        />
      )}
      <Suspense fallback={<EditorLoadingFallback />}>
        <EditorContent
          activeFile={activeFile}
          isVisible={isVisible}
          viewStateScopeId={activeViewStateId ?? activeFile.id}
          fileContents={fileContents}
          diffContents={diffContents}
          editBuffers={editorDrafts}
          openFiles={openFiles}
          worktreeEntries={model.worktreeEntries}
          resolvedLanguage={model.resolvedLanguage}
          isMarkdown={model.isMarkdown}
          isMermaid={model.isMermaid}
          isSvg={model.isSvg}
          isCsv={model.isCsv}
          isNotebook={model.isNotebook}
          customEditor={model.activeCustomEditor}
          mdViewMode={model.mdViewMode}
          inlineMarkdownRenderState={model.inlineMarkdownRenderState}
          isChangesMode={model.isDiffSurface && !model.isSingleDiff}
          sideBySide={sideBySide}
          pendingEditorReveal={pendingEditorReveal}
          handleContentChange={onContentChange}
          handleContentChangeForFile={onContentChangeForFile}
          handleDirtyStateHint={onDirtyStateHint}
          handleSave={onSave}
          handleSaveForFile={onSaveForFile}
          reloadContent={onReloadContent}
          showMarkdownTableOfContents={showMarkdownTableOfContents}
          showMarkdownFrontmatter={markdownFrontmatterVisible}
          onCloseMarkdownTableOfContents={onCloseMarkdownTableOfContents}
          markdownAnnotationsEnabled={markdownAnnotationsEnabled}
        />
      </Suspense>
    </div>
  )
  return <EditableMonacoProvider>{panel}</EditableMonacoProvider>
}

function EditorLoadingFallback(): JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
      {t('auto.components.editor.EditorPanelShell.e2c4dec350', 'Loading editor...')}
    </div>
  )
}
