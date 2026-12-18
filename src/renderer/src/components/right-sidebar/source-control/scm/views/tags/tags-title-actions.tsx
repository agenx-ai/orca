import React, { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { GIT_TAGS_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { FolderTagCreateForm } from '../../../folder/folder-tag-create-form'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { ScmViewTitleActionsProps } from '../scm-view-registry'
import { ScmViewRepoScope } from '../scm-view-repo-scope'
import { useTagActions } from './use-tag-actions'

function CreateTagButton({ repo }: { repo: ScmRepo }): React.JSX.Element {
  const t = useTranslate()
  const actions = useTagActions(repo)
  const capable = useRuntimeTargetCapability(repo.target, GIT_TAGS_RUNTIME_CAPABILITY)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const label = t('sourceControl.views.tags.create', 'Create Tag')
  const blocked =
    actions.blocked ??
    (capable === false
      ? t('sourceControl.views.tags.hostUpgrade', 'Update Orca on the host to manage tags.')
      : null)

  const submit = (): void => {
    const tagName = name.trim()
    if (!tagName) {
      return
    }
    void actions.create(tagName, message.trim()).then((created) => {
      if (created) {
        setOpen(false)
        setName('')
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
                data-testid="scm-tags-create"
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
      <PopoverContent align="end" density="flush" className="w-80">
        <div className="truncate px-2 pt-1.5 text-2xs text-muted-foreground">
          {t('sourceControl.views.tags.createIn', 'Tag HEAD in {{repo}}', { repo: repo.name })}
        </div>
        <FolderTagCreateForm
          busy={actions.busy || blocked !== null}
          name={name}
          message={message}
          onNameChange={setName}
          onMessageChange={setMessage}
          onCancel={() => setOpen(false)}
          onSubmit={submit}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Tags header: Create Tag (name, optional message) at HEAD of the active repository. */
export function TagsTitleActions({
  activeRepo
}: ScmViewTitleActionsProps): React.JSX.Element | null {
  if (!activeRepo) {
    return null
  }
  return (
    <ScmViewRepoScope key={activeRepo.key} repo={activeRepo}>
      <CreateTagButton repo={activeRepo} />
    </ScmViewRepoScope>
  )
}
