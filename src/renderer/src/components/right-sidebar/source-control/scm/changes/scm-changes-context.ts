import { createContext, useContext, useState } from 'react'
import type { SourceControlBranchCompareMenuActions } from '../../panel/header-overflow-menu'
import type { ScmChangesScopeMenuData } from './scm-changes-scope-menu'
import {
  loadScmChangesExpansion,
  saveScmChangesExpansion,
  type ScmChangesRepoExpansion
} from './scm-changes-expansion-persistence'

/** Pane-wide state the Changes bodies share: one filter for every repo and the pane's scroller. */
export type ScmChangesPaneState = {
  filterQuery: string
  setFilterQuery: (value: string) => void
  scroller: HTMLDivElement | null
  /** Null with several repos: each node row owns its controls instead of the pane title. */
  titleSlot: HTMLElement | null
  /** The lone repo's branch-compare items, shown in the pane's "…" menu. */
  publishMenu: ((actions: SourceControlBranchCompareMenuActions | null) => void) | null
  /** The focused repo's scope submenu; fed by that repo's section. */
  scopeMenu: ScmChangesScopeMenuData | null
  publishScopeMenu: ((repoKey: string, data: ScmChangesScopeMenuData | null) => void) | null
}

export const ScmChangesPaneContext = createContext<ScmChangesPaneState | null>(null)

export function useScmChangesPaneState(): ScmChangesPaneState | null {
  return useContext(ScmChangesPaneContext)
}

/** One repo's persisted disclosure, read by the panel view state in place of its session state. */
export type ScmChangesExpansion = {
  collapsedSections: Set<string>
  collapsedDirs: Set<string>
  toggleSection: (id: string) => void
  toggleDir: (key: string) => void
}

export const ScmChangesExpansionContext = createContext<ScmChangesExpansion | null>(null)

export function useScmChangesExpansion(): ScmChangesExpansion | null {
  return useContext(ScmChangesExpansionContext)
}

function toggled(values: readonly string[], value: string): string[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value]
}

export function useScmChangesRepoExpansion(
  persistKey: string | null,
  repoKey: string
): {
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  expansion: ScmChangesExpansion
} {
  const identity = `${persistKey ?? ''}\0${repoKey}`
  const load = (): ScmChangesRepoExpansion =>
    persistKey
      ? loadScmChangesExpansion(persistKey, repoKey)
      : { collapsed: false, sections: [], dirs: [] }
  const [state, setState] = useState(() => ({ identity, value: load() }))
  let value = state.value
  if (state.identity !== identity) {
    value = load()
    setState({ identity, value })
  }
  const update = (next: ScmChangesRepoExpansion): void => {
    setState({ identity, value: next })
    if (persistKey) {
      saveScmChangesExpansion(persistKey, repoKey, next)
    }
  }
  const expansion: ScmChangesExpansion = {
    collapsedSections: new Set(value.sections),
    collapsedDirs: new Set(value.dirs),
    toggleSection: (id) => update({ ...value, sections: toggled(value.sections, id) }),
    toggleDir: (key) => update({ ...value, dirs: toggled(value.dirs, key) })
  }
  return {
    collapsed: value.collapsed,
    setCollapsed: (collapsed) => update({ ...value, collapsed }),
    expansion
  }
}
