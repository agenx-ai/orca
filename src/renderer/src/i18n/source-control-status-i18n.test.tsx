// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as ScmViewStoreModule from '@/lib/source-control/scm-view/scm-view-store'
import { ScmRepoStatusSegment } from '@/components/status-bar/ScmRepoStatusSegment'

const mocks = vi.hoisted(() => ({
  activeRepo: {
    key: 'local::repo-1',
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    worktreeId: 'repo-1',
    worktreePath: '/repo',
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: 'Repo',
    pathLabel: '/repo',
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main'
  },
  statusBar: {
    view: {
      branch: 'main',
      markers: '*',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'sync',
        ahead: 2,
        behind: 1,
        upstreamName: 'origin/main',
        counts: '1↓ 2↑',
        blockedReason: null
      }
    },
    reachable: true,
    repoId: 'repo-1',
    canWrite: true,
    busyKind: null,
    runSync: vi.fn(),
    onBranchLanded: vi.fn()
  }
}))

vi.mock('@/lib/source-control/scm-view/scm-view-store', async (importOriginal) => {
  const actual = await importOriginal<typeof ScmViewStoreModule>()
  return { ...actual, useScmActiveRepo: () => mocks.activeRepo }
})

vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => mocks.statusBar
}))

vi.mock('@/components/right-sidebar/source-control/branches/WorkspaceBranchPicker', () => ({
  WorkspaceBranchPicker: ({ trigger }: { trigger?: ReactNode }) => <>{trigger}</>
}))

function renderSegment(): void {
  render(
    <TranslationScopeProvider>
      <TooltipProvider delayDuration={0}>
        <ScmRepoStatusSegment />
      </TooltipProvider>
    </TranslationScopeProvider>
  )
}

async function showTooltip(button: HTMLElement): Promise<HTMLElement> {
  fireEvent.blur(button)
  fireEvent.keyDown(document, { key: 'Tab' })
  fireEvent.focus(button)
  return await screen.findByRole('tooltip')
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
})

afterEach(async () => {
  cleanup()
  document.body.innerHTML = ''
  await setRendererUiLanguage('en')
})

describe('status bar branch and sync copy switching', () => {
  it('refreshes branch and sync labels, counts, and tooltips without remounting when the language changes', async () => {
    renderSegment()

    const branchButton = screen.getByRole('button', { name: 'Switch branch: main' })
    const syncButton = screen.getByRole('button', { name: 'Sync 1↓ 2↑' })
    expect(await showTooltip(branchButton)).toBeTruthy()
    await waitFor(() =>
      expect(screen.getByRole('tooltip').textContent).toContain('Switch branch: main')
    )
    await waitFor(() => expect(showTooltip(syncButton)).resolves.toBeTruthy())
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toContain('Pull 1, push 2'))

    await act(async () => {
      await setRendererUiLanguage('zh')
    })

    const zhBranchButton = screen.getByRole('button', { name: '切换分支：main' })
    const zhSyncButton = screen.getByRole('button', { name: '同步 1↓ 2↑' })
    expect(zhBranchButton).toBe(branchButton)
    expect(zhSyncButton).toBe(syncButton)
    const zhBranchTooltip = await showTooltip(zhBranchButton)
    expect(zhBranchTooltip.textContent).toContain('切换分支：main')
    await waitFor(() => expect(showTooltip(zhSyncButton)).resolves.toBeTruthy())
    await waitFor(() =>
      expect(screen.getByRole('tooltip').textContent).toContain('拉取 1 个，推送 2 个')
    )
  })
})
