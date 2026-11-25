import React from 'react'
import { Check } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ScmRepo } from '../repos/scm-repo-types'
import { filterScmViewRepos, toggleScmViewRepoFilter } from './scm-views-repo-filter'

const ALL_VALUE = '\0all'
const ITEM_CLASS = 'items-center gap-2 px-3 py-1.5 text-xs'

/**
 * Multi-select picker for the repositories the views pane shows, anchored to `children`; each pick
 * applies at once.
 */
export function ScmViewsRepoFilterPopover({
  open,
  repos,
  repoFilter,
  onOpenChange,
  onChange,
  children
}: {
  open: boolean
  repos: readonly ScmRepo[]
  repoFilter: readonly string[] | null
  onOpenChange: (open: boolean) => void
  onChange: (filter: string[] | null) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const shown = new Set(filterScmViewRepos(repos, repoFilter).map((repo) => repo.key))
  const keys = repos.map((repo) => repo.key)
  const showAll = t('sourceControl.views.showAllRepositories', 'Show All Repositories')
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div className="flex items-center">{children}</div>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-[min(320px,calc(100vw-1rem))] p-0"
        data-testid="scm-views-repo-filter"
      >
        <Command loop>
          <CommandInput
            autoFocus
            placeholder={t('sourceControl.views.filterRepositoriesSearch', 'Search repositories')}
            className="text-xs"
          />
          <CommandList>
            <CommandEmpty>
              {t(
                'sourceControl.views.filterRepositoriesEmpty',
                'No repositories match your search'
              )}
            </CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={ALL_VALUE}
                keywords={[showAll]}
                className={ITEM_CLASS}
                onSelect={() => onChange(null)}
              >
                <Check
                  className={cn(
                    'size-3 text-muted-foreground',
                    shown.size !== repos.length && 'opacity-0'
                  )}
                />
                {showAll}
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              {repos.map((repo) => {
                const selected = shown.has(repo.key)
                return (
                  <CommandItem
                    key={repo.key}
                    value={repo.key}
                    keywords={[repo.name, repo.pathLabel]}
                    // The last shown repository stays; an empty pane would hide the filter row too.
                    disabled={selected && shown.size === 1}
                    data-testid="scm-views-repo-filter-item"
                    className={ITEM_CLASS}
                    onSelect={() => onChange(toggleScmViewRepoFilter(keys, repoFilter, repo.key))}
                  >
                    <Check
                      className={cn('size-3 text-muted-foreground', !selected && 'opacity-0')}
                    />
                    <span className="min-w-0 truncate font-medium">{repo.name}</span>
                    <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                      {repo.pathLabel}
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
