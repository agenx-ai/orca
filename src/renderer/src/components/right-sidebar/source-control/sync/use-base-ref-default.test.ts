// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ watchRuntimeRepoBaseRefDefault: vi.fn() }))

vi.mock('@/runtime/source-control/references/runtime-repo-client', () => ({
  watchRuntimeRepoBaseRefDefault: mocks.watchRuntimeRepoBaseRefDefault
}))

import { useSourceControlBaseRefDefault } from './use-base-ref-default'
import type { watchRuntimeRepoBaseRefDefault } from '@/runtime/source-control/references/runtime-repo-client'

type Props = Parameters<typeof useSourceControlBaseRefDefault>[0]
type Handlers = Parameters<typeof watchRuntimeRepoBaseRefDefault>[2]

const BASE: Props = {
  activeRepoConnectionId: null,
  activeRepoExecutionHostId: 'local',
  activeRepoId: 'repo',
  isBranchVisible: true,
  isFolder: false
}

function resolveBase(defaultBaseRef: string | null): void {
  mocks.watchRuntimeRepoBaseRefDefault.mockImplementation((_host, _repo, handlers: Handlers) => {
    handlers.onResult({ defaultBaseRef, remoteCount: defaultBaseRef ? 1 : 0 })
    return () => {}
  })
}

function useDefault(props: Props): string | null {
  return useSourceControlBaseRefDefault(props)
}

describe('useSourceControlBaseRefDefault', () => {
  it('keeps the base while the same owner becomes visible again', () => {
    resolveBase('origin/main')
    const { result, rerender } = renderHook(useDefault, { initialProps: BASE })
    expect(result.current).toBe('origin/main')

    // Re-showing the same repo re-subscribes; the old base stays until the new read answers.
    mocks.watchRuntimeRepoBaseRefDefault.mockImplementation(() => () => {})
    rerender({ ...BASE, isBranchVisible: false })
    rerender({ ...BASE, isBranchVisible: true })
    expect(result.current).toBe('origin/main')
  })

  it('clears the base when the repo owner changes', () => {
    resolveBase('origin/main')
    const { result, rerender } = renderHook(useDefault, { initialProps: BASE })
    expect(result.current).toBe('origin/main')

    mocks.watchRuntimeRepoBaseRefDefault.mockImplementation(() => () => {})
    rerender({ ...BASE, activeRepoId: 'other' })
    expect(result.current).toBeNull()
  })

  it('clears the base when the execution host changes', () => {
    resolveBase('origin/main')
    const { result, rerender } = renderHook(useDefault, { initialProps: BASE })
    expect(result.current).toBe('origin/main')

    mocks.watchRuntimeRepoBaseRefDefault.mockImplementation(() => () => {})
    rerender({ ...BASE, activeRepoExecutionHostId: 'ssh:host' })
    expect(result.current).toBeNull()
  })
})
