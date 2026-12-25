// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { GitHistoryResult } from '../../../../../../../shared/git/history/git-history-types'
import type { GitHistoryPanelState } from '../../sync/use-git-history'
import { ALL_CHANGES_SCOPE, type SourceControlChangeScope } from '../../panel/change-scope'
import {
  ScmChangesScopeMenuContent,
  ScmChangesScopeSubMenu,
  type ScmChangesScopeMenuData
} from './scm-changes-scope-menu'

vi.mock('@/i18n/i18n', () => ({
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) => {
    const template =
      values?.count === 1 && typeof values.defaultValue_one === 'string'
        ? values.defaultValue_one
        : fallback
    return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(values?.[name] ?? ''))
  }
}))

const COMMIT = {
  id: '191266b0000000000000000000000000000000000',
  displayId: '191266b',
  parentIds: [],
  subject: 'Retire PR recovery epochs',
  message: 'Retire PR recovery epochs',
  author: 'Jinjing',
  timestamp: 1_763_000_000_000
}

const PAGE: GitHistoryResult = {
  items: [COMMIT],
  currentRef: { id: 'refs/heads/feature', name: 'feature', revision: 'h1' },
  branch: {
    baseRef: { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'b1' },
    ahead: 1,
    behind: 0,
    unpushed: 1
  },
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50
}

afterEach(cleanup)

const DEFAULT_HISTORY: GitHistoryPanelState = { status: 'ready', result: PAGE }

function Harness({
  history = DEFAULT_HISTORY,
  onRetry = vi.fn(),
  onOpenChange = vi.fn(),
  initialScope = ALL_CHANGES_SCOPE,
  onChange,
  baseRef = null,
  onChangeBaseRef = vi.fn(),
  graphSupported = true,
  onOpenGitGraph = vi.fn(),
  menuOpen = false
}: {
  history?: GitHistoryPanelState
  onRetry?: () => void
  onOpenChange?: (open: boolean) => void
  initialScope?: SourceControlChangeScope
  onChange?: (scope: SourceControlChangeScope) => void
  baseRef?: string | null
  onChangeBaseRef?: () => void
  graphSupported?: boolean
  onOpenGitGraph?: () => void
  menuOpen?: boolean
}): React.JSX.Element {
  const [scope, setScope] = useState(initialScope)
  const data: ScmChangesScopeMenuData = {
    scope,
    onScopeChange: (next) => {
      setScope(next)
      onChange?.(next)
    },
    menuOpen: menuOpen ?? false,
    onOpenChange,
    baseRef,
    onChangeBaseRef,
    allDetail: '2 files · 1 commit',
    uncommittedDetail: '1 file',
    historyContextKey: 'history-context',
    historyState: history,
    graphSupported,
    onOpenGitGraph,
    onRetry
  }
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger asChild>
        <button type="button">open</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <ScmChangesScopeMenuContent data={data} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

describe('ScmChangesScopeMenuContent', () => {
  it('offers All changes, Uncommitted and the branch commits as a radio group', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    expect(screen.getByRole('menuitemradio', { name: /All changes/ }).textContent).toContain(
      '2 files · 1 commit'
    )
    expect(
      screen.getByRole('menuitemradio', { name: /All changes/ }).getAttribute('aria-checked')
    ).toBe('true')
    expect(screen.getByRole('menuitemradio', { name: /Uncommitted/ }).textContent).toContain(
      '1 file'
    )
    expect(screen.getByText('Commits on this branch')).toBeTruthy()

    fireEvent.click(screen.getByRole('menuitemradio', { name: /Uncommitted/ }))
    expect(onChange).toHaveBeenCalledWith({ kind: 'uncommitted' })
  })

  it('picks a commit with the page it came from', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)

    fireEvent.click(screen.getByRole('menuitemradio', { name: /Retire PR recovery/ }))
    expect(onChange).toHaveBeenCalledWith({
      kind: 'commit',
      commit: COMMIT,
      pickedBaseOid: 'b1',
      pickedFromBranchPage: true
    })
  })

  it('filters a long commit list and shows the picked scope as checked', () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      ...COMMIT,
      id: `commit-${index}`,
      displayId: `c${index}`,
      subject: `Change ${index + 1}`
    }))
    render(
      <Harness
        history={{
          status: 'ready',
          result: { ...PAGE, items, branch: { ...PAGE.branch!, ahead: 12, unpushed: 12 } }
        }}
      />
    )

    const filter = screen.getByRole('textbox', { name: 'Filter commits' })
    fireEvent.change(filter, { target: { value: 'Change 12' } })
    expect(screen.queryByRole('menuitemradio', { name: /^Change 1\b/ })).toBeNull()
    const picked = screen.getByRole('menuitemradio', { name: /^Change 12/ })
    expect(picked.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(picked)
    expect(picked.getAttribute('aria-checked')).toBe('true')
    expect(
      screen.getByRole('menuitemradio', { name: /All changes/ }).getAttribute('aria-checked')
    ).toBe('false')
  })

  it('retries a failed history load from a keyboard-reachable menu item', () => {
    const onRetry = vi.fn()
    render(
      <Harness history={{ status: 'error', error: 'offline', result: PAGE }} onRetry={onRetry} />
    )

    fireEvent.click(screen.getByRole('menuitem', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('keeps arrow keys in the commit filter while an IME composes and moves out otherwise', () => {
    const items = Array.from({ length: 12 }, (_, index) => ({
      ...COMMIT,
      id: `commit-${index}`,
      displayId: `c${index}`,
      subject: `Change ${index + 1}`
    }))
    render(
      <Harness
        history={{
          status: 'ready',
          result: { ...PAGE, items, branch: { ...PAGE.branch!, ahead: 12, unpushed: 12 } }
        }}
      />
    )

    const filter = screen.getByRole('textbox', { name: 'Filter commits' })
    filter.focus()
    fireEvent.keyDown(filter, { key: 'ArrowDown', keyCode: 229 })
    expect(document.activeElement).toBe(filter)
    fireEvent.keyDown(filter, { key: 'ArrowDown', isComposing: true })
    expect(document.activeElement).toBe(filter)

    fireEvent.keyDown(filter, { key: 'ArrowDown' })
    const firstCommit = screen.getByRole('menuitemradio', { name: /^Change 1\b/ })
    expect(document.activeElement).toBe(firstCommit)
    fireEvent.keyDown(firstCommit, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(filter)
  })

  it('scrolls a long commit list inside a bounded scrollable submenu', async () => {
    const items = Array.from({ length: 25 }, (_, index) => ({
      ...COMMIT,
      id: `commit-${index}`,
      displayId: `c${index}`,
      subject: `Change ${index + 1}`
    }))
    const data: ScmChangesScopeMenuData = {
      scope: ALL_CHANGES_SCOPE,
      onScopeChange: vi.fn(),
      menuOpen: true,
      onOpenChange: vi.fn(),
      baseRef: null,
      onChangeBaseRef: vi.fn(),
      allDetail: '2 files',
      uncommittedDetail: '1 file',
      historyContextKey: 'history-context',
      historyState: {
        status: 'ready',
        result: { ...PAGE, items, branch: { ...PAGE.branch!, ahead: 25, unpushed: 25 } }
      },
      graphSupported: true,
      onOpenGitGraph: vi.fn(),
      onRetry: vi.fn()
    }
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger asChild>
          <button type="button">open</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <ScmChangesScopeSubMenu data={data} />
        </DropdownMenuContent>
      </DropdownMenu>
    )

    const trigger = screen.getByTestId('scm-changes-scope-trigger')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    const submenu = await vi.waitFor(() => {
      const element = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
      if (!(element instanceof HTMLElement)) {
        throw new Error('Scope submenu did not open')
      }
      return element
    })
    expect(submenu.className).toContain('overflow-y-auto')
    expect(submenu.className).toContain('max-h-(--radix-dropdown-menu-content-available-height)')
    expect(screen.getAllByRole('menuitemradio', { name: /^Change / })).toHaveLength(25)
  })

  it('offers Compare to the short base ref and opens the base picker', () => {
    const onChangeBaseRef = vi.fn()
    render(<Harness baseRef="refs/heads/main" onChangeBaseRef={onChangeBaseRef} />)

    expect(screen.getByRole('menuitem', { name: /Compare to main/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: /Compare to main/ }))
    expect(onChangeBaseRef).toHaveBeenCalledOnce()
  })

  it('shows Older history in Git Graph, disabled when the host cannot open it', () => {
    const onOpenGitGraph = vi.fn()
    const { rerender } = render(<Harness graphSupported onOpenGitGraph={onOpenGitGraph} />)

    fireEvent.click(screen.getByRole('menuitem', { name: /Older history in Git Graph/ }))
    expect(onOpenGitGraph).toHaveBeenCalledOnce()

    rerender(<Harness graphSupported={false} onOpenGitGraph={onOpenGitGraph} />)
    expect(
      screen
        .getByRole('menuitem', { name: /Older history in Git Graph/ })
        .getAttribute('aria-disabled')
    ).toBe('true')
  })

  it('reports the submenu closed when the parent menu unmounts', () => {
    const onOpenChange = vi.fn()
    const data: ScmChangesScopeMenuData = {
      scope: ALL_CHANGES_SCOPE,
      onScopeChange: vi.fn(),
      menuOpen: false,
      onOpenChange,
      baseRef: null,
      onChangeBaseRef: vi.fn(),
      allDetail: '',
      uncommittedDetail: '',
      historyContextKey: 'history-context',
      historyState: DEFAULT_HISTORY,
      graphSupported: true,
      onOpenGitGraph: vi.fn(),
      onRetry: vi.fn()
    }
    const { unmount } = render(
      <DropdownMenu open>
        <DropdownMenuContent>
          <ScmChangesScopeSubMenu data={data} />
        </DropdownMenuContent>
      </DropdownMenu>
    )
    onOpenChange.mockClear()

    unmount()

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
