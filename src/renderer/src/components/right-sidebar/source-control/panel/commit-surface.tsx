import { useStore } from 'zustand'
import { useTranslate } from '@/i18n/use-translate'
import { getScreenSubmitShortcutLabel } from '@/lib/keyboard/screen-submit-shortcut'
import { githubCreationImageUploadAddress } from '@/components/github/github-creation-image-upload-address'
import { CreateHostedReviewComposer } from '../../hosted-review/creation/CreateHostedReviewComposer'
import { CommitArea } from '../commit/commit-area'
import { localizedDivergedTwinsNextStep } from '../review/source-control-primary-action'
import { commitHistoryKey } from '../scm/changes/commit-message-history'
import type { SourceControlPanelReadyProps } from './panel-props'

type SourceControlCommitSurfaceProps = SourceControlPanelReadyProps & {
  showGenericEmptyState: boolean
}

export function SourceControlCommitSurface({
  activeRepo,
  changesPane,
  model,
  showGenericEmptyState,
  worktreePath
}: SourceControlCommitSurfaceProps) {
  const t = useTranslate()
  const {
    activeConnectionId,
    activeGroupId,
    activeSourceControlLaunchPlatform,
    activeWorktreeId,
    branchName,
    commitError,
    commitFailureRecoveryPrompt,
    createPrIntentNotice,
    directCreatePrAction,
    divergedTwinsNextStep,
    dropdownItems,
    generateError,
    getLaunchActionRecipe,
    grouped,
    handleActionInvoke,
    handleCancelGenerate,
    handleCancelGeneratePullRequestFields,
    handleCreatePullRequest,
    handleFixCommitFailureWithAI,
    handleFixPushFailureWithAI,
    handleGenerateCommitMessageClick,
    handleGeneratePullRequestFieldsClick,
    handlePrimaryClick,
    hasPartiallyStagedChanges,
    hostedReviewCreateProvider,
    inFlightRemoteOpKind,
    isAbortingOperation,
    isCommitting,
    isCreatePrIntentInFlight,
    isCreatingPr,
    isGenerating,
    isLaunchingCommitFailureAgent,
    isLaunchingPushFailureAgent,
    isRemoteOperationActive,
    openSourceControlAiSettings,
    prAiGenerationEnabled,
    prBase,
    prBaseQuery,
    prBaseResults,
    prBaseSearchError,
    prBaseSearchPending,
    prBody,
    prDraft,
    prGenerateDisabled,
    prGenerateDisabledReason,
    prGenerateError,
    prGenerating,
    prRepoDefaultBaseRef,
    prStackedCreationSupported,
    prTitle,
    primaryAction,
    pushRecovery,
    remoteActionError,
    remoteStatusForActions,
    resolvedCommitMessageAi,
    saveLaunchActionDefault,
    setPrBase,
    setPrBaseQuery,
    setPrBaseResults,
    setPrBody,
    setPrDraft,
    setPrTitle,
    sourceControlAiActionsVisible,
    stackParentReview,
    unresolvedConflicts,
    updateCommitDraft,
    operationView
  } = model
  const commitMessage = useStore(operationView, (s) => s.draft)
  const upstreamName = remoteStatusForActions?.upstreamName
  const divergedTwinsNotice = divergedTwinsNextStep
    ? localizedDivergedTwinsNextStep(divergedTwinsNextStep, upstreamName)
    : null
  // Sync's review stop is the only Sync error shown verbatim (others are rewritten), and the
  // warning line already names its next step; matching on text would break on a language switch.
  const hideTwinsSyncStop =
    divergedTwinsNotice !== null &&
    remoteActionError?.kind === 'sync' &&
    remoteActionError.message === remoteActionError.rawError

  const createReviewComposer = directCreatePrAction ? (
    <CreateHostedReviewComposer
      key={`${activeRepo.id}:${activeWorktreeId ?? worktreePath}:${branchName}`}
      imageUploadPending={model.prImageUploadPending}
      imageUpload={githubCreationImageUploadAddress(
        activeRepo,
        worktreePath,
        hostedReviewCreateProvider,
        model.onPrImageUploadPending
      )}
      provider={hostedReviewCreateProvider}
      branch={branchName}
      base={prBase}
      repoDefaultBase={prRepoDefaultBaseRef}
      setBase={setPrBase}
      title={prTitle}
      setTitle={setPrTitle}
      body={prBody}
      setBody={setPrBody}
      draft={prDraft}
      setDraft={setPrDraft}
      stackedCreationSupported={prStackedCreationSupported}
      stackParentReview={stackParentReview}
      baseQuery={prBaseQuery}
      setBaseQuery={setPrBaseQuery}
      baseResults={prBaseResults}
      setBaseResults={setPrBaseResults}
      baseSearchPending={prBaseSearchPending}
      baseSearchError={prBaseSearchError}
      aiGenerationEnabled={sourceControlAiActionsVisible && prAiGenerationEnabled}
      generating={prGenerating}
      generateDisabled={prGenerateDisabled}
      generateDisabledReason={prGenerateDisabledReason}
      generateError={prGenerateError}
      createError={
        createPrIntentNotice?.tone === 'destructive' ? createPrIntentNotice.message : null
      }
      isCreating={isCreatingPr}
      primaryAction={directCreatePrAction}
      dropdownItems={dropdownItems}
      onGenerate={handleGeneratePullRequestFieldsClick}
      onCancelGenerate={handleCancelGeneratePullRequestFields}
      onPrimaryAction={(stacked) => {
        void handleCreatePullRequest(stacked)
      }}
      onDropdownAction={handleActionInvoke}
    />
  ) : null
  // The Changes pane keeps its commit input, so Amend's prefill stays visible; the composer follows it.
  if (createReviewComposer && !changesPane) {
    return createReviewComposer
  }

  const commitArea = (
    <CommitArea
      worktreeId={activeWorktreeId}
      connectionId={activeConnectionId}
      repoId={activeRepo.id}
      launchPlatform={activeSourceControlLaunchPlatform}
      commitMessage={commitMessage}
      commitMessagePlaceholder={
        branchName
          ? t(
              'sourceControl.changes.messagePlaceholder',
              'Message ({{shortcut}} to commit on "{{branch}}")',
              {
                shortcut: getScreenSubmitShortcutLabel(),
                branch: branchName
              }
            )
          : undefined
      }
      commitHistoryKey={
        activeWorktreeId ? commitHistoryKey(model.activeWorktree?.hostId, activeWorktreeId) : null
      }
      commitError={commitError}
      commitFailureRecoveryPrompt={commitFailureRecoveryPrompt}
      pushRecovery={pushRecovery}
      remoteActionError={
        pushRecovery || hideTwinsSyncStop ? null : (remoteActionError?.message ?? null)
      }
      divergedTwinsNotice={divergedTwinsNotice}
      // The composer below shows its own create failure.
      createPrIntentNotice={
        createReviewComposer && createPrIntentNotice?.tone === 'destructive'
          ? null
          : createPrIntentNotice
      }
      isCommitting={isCommitting}
      isFixingCommitFailureWithAI={isLaunchingCommitFailureAgent}
      isFixingPushFailureWithAI={isLaunchingPushFailureAgent}
      isCreatingPr={isCreatingPr || isCreatePrIntentInFlight}
      isCreatePrIntentInFlight={isCreatePrIntentInFlight}
      groupId={activeGroupId ?? activeWorktreeId}
      showComposer={Boolean(changesPane) || !showGenericEmptyState}
      commitMessageAlwaysEditable={Boolean(changesPane)}
      sourceControlAiActionsVisible={sourceControlAiActionsVisible}
      aiAgentConfigured={resolvedCommitMessageAi?.ok === true}
      isGenerating={isGenerating}
      generateError={generateError}
      stagedCount={grouped.staged.length}
      hasPartiallyStagedChanges={hasPartiallyStagedChanges}
      hasUnresolvedConflicts={unresolvedConflicts.length > 0}
      isRemoteOperationActive={isRemoteOperationActive || isAbortingOperation}
      inFlightRemoteOpKind={inFlightRemoteOpKind}
      primaryAction={primaryAction}
      dropdownItems={dropdownItems}
      fixCommitFailureRecipe={getLaunchActionRecipe('fixCommitFailure')}
      fixPushFailureRecipe={getLaunchActionRecipe('fixPushFailure')}
      onCommitMessageChange={(value) => {
        if (!activeWorktreeId) {
          return
        }
        updateCommitDraft(value)
      }}
      onGenerate={handleGenerateCommitMessageClick}
      onCancelGenerate={handleCancelGenerate}
      onSaveLaunchActionDefault={saveLaunchActionDefault}
      onOpenSourceControlAiSettings={openSourceControlAiSettings}
      onFixCommitFailureWithAI={handleFixCommitFailureWithAI}
      onFixPushFailureWithAI={handleFixPushFailureWithAI}
      onPrimaryAction={handlePrimaryClick}
      onDropdownAction={handleActionInvoke}
    />
  )
  return createReviewComposer ? (
    <>
      {commitArea}
      {createReviewComposer}
    </>
  ) : (
    commitArea
  )
}
