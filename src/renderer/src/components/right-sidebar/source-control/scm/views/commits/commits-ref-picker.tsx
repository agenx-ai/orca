import React, { useEffect, useRef, useState } from 'react'
import { Cloud, GitBranch, Tag } from 'lucide-react'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeGitRefs } from '@/runtime/source-control/git/runtime-git-status-client'
import type {
  GitHistoryItemRef,
  GitHistoryRefCategory
} from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoGitContext, scmRepoRouteKey } from '../scm-view-repo-git'

/** `id` is the full refname Git reads; `name` is for display. */
export type CommitsPickedRef = Pick<GitHistoryItemRef, 'id' | 'name'>

type Loaded = { route: string; refs: GitHistoryItemRef[]; error: string | null }

const GROUPS: { category: GitHistoryRefCategory; icon: typeof GitBranch }[] = [
  { category: 'branches', icon: GitBranch },
  { category: 'remote branches', icon: Cloud },
  { category: 'tags', icon: Tag }
]

/**
 * Picks the branch, remote branch or tag to compare HEAD with, anchored to `children`; refs load
 * each time it opens.
 */
export function CommitsRefPicker({
  repo,
  open,
  onOpenChange,
  onPick,
  children
}: {
  repo: ScmRepo
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (ref: CommitsPickedRef) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const route = scmRepoRouteKey(repo)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const repoRef = useRef(repo)
  useEffect(() => {
    repoRef.current = repo
  })

  useEffect(() => {
    if (!open) {
      return
    }
    let current = true
    void Promise.resolve()
      .then(() => getRuntimeGitRefs(scmRepoGitContext(repoRef.current)))
      .then(
        (refs) => current && setLoaded({ route, refs, error: null }),
        (error: unknown) =>
          current &&
          setLoaded({
            route,
            refs: [],
            error: error instanceof Error ? error.message : String(error)
          })
      )
    return () => {
      current = false
    }
  }, [open, route])

  const own = loaded?.route === route ? loaded : null
  const labels: Record<GitHistoryRefCategory, string> = {
    branches: t('sourceControl.views.refBranches', 'Branches'),
    'remote branches': t('sourceControl.views.refRemoteBranches', 'Remote Branches'),
    tags: t('sourceControl.views.refTags', 'Tags'),
    commits: ''
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div>{children}</div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[min(320px,calc(100vw-1rem))] p-0"
        data-testid="scm-commits-compare-picker"
      >
        <Command loop>
          <CommandInput
            autoFocus
            placeholder={t('sourceControl.views.compareWithSearch', 'Search branches and tags')}
            className="text-xs"
          />
          <CommandList className="max-h-[min(420px,calc(100vh-14rem))]">
            <CommandEmpty>
              {own?.error ??
                (own
                  ? t('sourceControl.views.compareWithEmpty', 'No matching refs')
                  : t('sourceControl.views.loading', 'Loading…'))}
            </CommandEmpty>
            {GROUPS.map(({ category, icon: Icon }) => {
              const refs = own?.refs.filter((ref) => ref.category === category) ?? []
              return refs.length > 0 ? (
                <CommandGroup key={category} heading={labels[category]}>
                  {refs.map((ref) => (
                    <CommandItem
                      key={ref.id}
                      value={ref.id}
                      keywords={[ref.name]}
                      className="items-center gap-2 px-3 py-1.5 text-xs"
                      onSelect={() => onPick({ id: ref.id, name: ref.name })}
                    >
                      <Icon className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 truncate">{ref.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
