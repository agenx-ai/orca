import React from 'react'
import { GitBranch, GitFork } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useContributorsScope } from './contributors-scope'

/** Contributors header: count commits on the current branch or on all branches. */
export function ContributorsTitleActions(): React.JSX.Element {
  const t = useTranslate()
  const [scope, setScope] = useContributorsScope()
  const currentLabel = t('sourceControl.views.contributors.scopeHead', 'Current Branch')
  const allLabel = t('sourceControl.views.contributors.scopeAll', 'All Branches')
  const label = t('sourceControl.views.contributors.scope', 'Contributors: {{scope}}', {
    scope: scope === 'all' ? allLabel : currentLabel
  })
  const Icon = scope === 'all' ? GitFork : GitBranch
  return (
    <Tooltip>
      <DropdownMenu>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5"
              data-testid="scm-contributors-scope"
              data-scope={scope}
              aria-label={label}
            >
              <Icon className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <DropdownMenuContent align="end" className="min-w-[160px]">
          <DropdownMenuRadioGroup
            value={scope}
            onValueChange={(value) => setScope(value === 'all' ? 'all' : 'head')}
          >
            <DropdownMenuRadioItem value="head">{currentLabel}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="all">{allLabel}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
