import React, { useState } from 'react'
import { Archive, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { GIT_STASH_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { FolderStashCreateForm } from '../../../folder/folder-stash-create-form'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { ActionItem } from '../../repositories/repository-action-item'
import {
  askRepositoryFields,
  repositoryActionCopy
} from '../../repositories/repository-action-prompts'
import type { ScmViewTitleActionsProps } from '../scm-view-registry'
import { ScmViewRepoScope } from '../scm-view-repo-scope'
import { scmWriteReason } from '../scm-view-write-rules'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'
import { useStashActions, type StashActions } from './use-stash-actions'

function StashChangesButton({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  const actions = useStashActions(repo)
  const capable = useRuntimeTargetCapability(repo.target, GIT_STASH_RUNTIME_CAPABILITY)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [includeUntracked, setIncludeUntracked] = useState(false)
  const label = t('sourceControl.views.stashes.stashChanges', 'Stash Changes')
  const blocked =
    actions.blocked ??
    (capable === false
      ? t('sourceControl.views.stashes.hostUpgrade', 'Update Orca on the host to manage stashes.')
      : null)

  const submit = (): void => {
    void actions.create(message.trim(), includeUntracked).then((created) => {
      if (created) {
        setOpen(false)
        setMessage('')
      }
    })
  }

  return (
    <Popover open={open && blocked === null} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5"
                data-testid="scm-stashes-create"
                aria-label={blocked ? `${label}. ${blocked}` : label}
                disabled={blocked !== null}
              >
                <Plus className="size-3.5" />
              </Button>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {blocked ?? label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" density="flush" className="w-72">
        <div className="truncate px-2 pt-1.5 text-2xs text-muted-foreground">
          {t('sourceControl.views.stashes.stashIn', 'Stash changes in {{repo}}', {
            repo: repo.name
          })}
        </div>
        <FolderStashCreateForm
          busy={actions.busy || blocked !== null}
          message={message}
          includeUntracked={includeUntracked}
          onMessageChange={setMessage}
          onIncludeUntrackedChange={setIncludeUntracked}
          onCancel={() => setOpen(false)}
          onSubmit={submit}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Stash Staged (message) and Drop All Stashes (confirmed), mounted while the menu is open. */
function StashMoreActionsItems({
  repo,
  actions
}: {
  repo: ScmRepo
  actions: StashActions
}): React.JSX.Element {
  const t = useTranslate()
  const copy = repositoryActionCopy(t)
  const prompt = useConfirmationDialog()
  const support = useScmViewWriteSupport(repo)
  const reason = scmWriteReason(support.gateReason, support.refActionsV2, support.upgrade)
  const stashStaged = async (): Promise<void> => {
    const values = await askRepositoryFields(prompt, {
      title: copy.stashStaged,
      confirmLabel: copy.stashConfirm,
      inputs: [{ id: 'message', label: copy.stashMessage }]
    })
    if (values) {
      await actions.createStaged(values.message.trim())
    }
  }
  return (
    <>
      <ActionItem
        icon={Archive}
        label={copy.stashStaged}
        reason={reason}
        disabled={actions.busy}
        onSelect={() => void stashStaged()}
      />
      <DropdownMenuSeparator />
      <ActionItem
        icon={Trash2}
        label={t('sourceControl.views.stashes.dropAll', 'Drop All Stashes…')}
        reason={reason}
        disabled={actions.busy}
        onSelect={actions.dropAll}
      />
    </>
  )
}

function StashMoreActions({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  // Outside the menu: its dialogs and writes outlive the menu closing.
  const actions = useStashActions(repo)
  const label = t('sourceControl.views.stashes.moreActions', 'More Stash Actions')
  return (
    <>
      <Tooltip>
        <DropdownMenu>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5"
                data-testid="scm-stashes-more"
                aria-label={label}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <DropdownMenuContent align="end" className="min-w-[180px]">
            <StashMoreActionsItems repo={repo} actions={actions} />
          </DropdownMenuContent>
        </DropdownMenu>
        <TooltipContent side="top" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
      {actions.dialog}
    </>
  )
}

/** Stashes header: Stash Changes (message, include untracked), then Stash Staged and Drop All in "…". */
export function StashesTitleActions({
  activeRepo
}: ScmViewTitleActionsProps): React.JSX.Element | null {
  if (!activeRepo) {
    return null
  }
  return (
    <ScmViewRepoScope key={activeRepo.key} repo={activeRepo}>
      <StashChangesButton repo={activeRepo} />
      <StashMoreActions repo={activeRepo} />
    </ScmViewRepoScope>
  )
}
