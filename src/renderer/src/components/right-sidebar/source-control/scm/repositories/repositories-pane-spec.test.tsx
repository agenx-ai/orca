// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Translate } from '@/i18n/use-translate'
import type { FolderNestedRepoScanResult } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { ScmFolderScanState, ScmRepositoriesModel } from '../repos/use-scm-repositories'
import {
  isBackgroundRepositoriesScan,
  scanNotices,
  useRepositoriesPaneSpec
} from './repositories-pane-spec'

const translateMock: Translate = (_key, fallback, params) => {
  if (!params) {
    return fallback
  }
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    fallback
  )
}

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => translateMock
}))

vi.mock('@/store/index', () => {
  const state = {}
  const subscribe = () => () => {}
  const useAppStore = Object.assign(() => null, {
    getState: () => state,
    getInitialState: () => state,
    subscribe,
    subscribeKeys: subscribe
  })
  return { useAppStore }
})

vi.mock('./use-repositories-view-state', () => ({
  DEFAULT_REPOSITORIES_VISIBLE: 10,
  useRepositoriesViewState: () => ({
    sort: 'discovery' as const,
    setSort: () => {},
    visibleRows: 10,
    setVisibleRows: () => {},
    expandedOverrides: {},
    setExpanded: () => {}
  })
}))

vi.mock('./submodule-actions-menu', () => ({
  useSubmoduleTasks: () => ({})
}))

function makeRepo(name: string): ScmRepo {
  return {
    key: `local::nested:${name}`,
    origin: 'nested',
    kind: 'repository',
    scope: null,
    worktreeId: `nested:${name}`,
    worktreePath: `/folder/${name}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name,
    pathLabel: name,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: { relativePath: name, displayName: name, depth: 1, branch: 'main' },
    initialBranch: 'main'
  }
}

function makeScanResult(): FolderNestedRepoScanResult {
  return {
    folderPath: '/folder',
    repos: [{ relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' }],
    durationMs: 1,
    maxDepth: 5,
    maxRepos: 100,
    settingsFingerprint: 'fp-1',
    settingsError: false,
    autorefresh: true,
    autofetch: false,
    autofetchPeriod: 180,
    stopped: false,
    timedOut: false,
    truncated: false
  }
}

function makeScan(overrides: Partial<ScmFolderScanState> = {}): ScmFolderScanState {
  return {
    result: makeScanResult(),
    settingsVerified: true,
    rootVerified: true,
    loading: false,
    scanning: false,
    scanProgress: null,
    stopped: false,
    error: null,
    rescan: () => {},
    rescanVersion: 0,
    cancelScan: () => {},
    updateRepoBranch: () => {},
    ...overrides
  }
}

function makeModel(overrides: Partial<ScmRepositoriesModel> = {}): ScmRepositoriesModel {
  return {
    repos: [makeRepo('app')],
    scopeKey: 'folder:root',
    folder: null,
    nestedSupport: 'ready',
    rootRepoSupported: true,
    scan: makeScan(),
    disconnected: false,
    refreshSettings: null,
    ...overrides
  }
}

afterEach(() => {
  cleanup()
})

describe('repositories pane scan indicator', () => {
  it('keeps the leading notice row with Stop when no repository rows are shown', () => {
    const cancelScan = vi.fn()
    const coldModel = makeModel({
      repos: [],
      scan: makeScan({
        result: null,
        loading: true,
        scanning: true,
        scanProgress: 2,
        cancelScan
      })
    })
    expect(isBackgroundRepositoriesScan(coldModel)).toBe(false)
    const coldNotices = scanNotices(coldModel, translateMock, null)
    expect(coldNotices.leading).toHaveLength(1)
    expect(coldNotices.leading[0]).toMatchObject({
      id: 'scanning',
      testId: 'folder-repos-scanning',
      text: 'Scanning repositories… 2'
    })
    expect(coldNotices.leading[0]?.action?.label).toBe('Stop')

    const emptyModel = makeModel({
      repos: [],
      scan: makeScan({
        result: { ...makeScanResult(), repos: [] },
        loading: false,
        scanning: true,
        scanProgress: 0
      })
    })
    expect(isBackgroundRepositoriesScan(emptyModel)).toBe(false)
    expect(scanNotices(emptyModel, translateMock, null).leading).toHaveLength(1)
  })

  it('skips the notice row even when loading is true if repository rows are already displayed', () => {
    const partialLoadingModel = makeModel({
      repos: [makeRepo('app')],
      scan: makeScan({
        result: makeScanResult(),
        loading: true,
        scanning: true,
        scanProgress: 1
      })
    })
    expect(isBackgroundRepositoriesScan(partialLoadingModel)).toBe(true)
    expect(scanNotices(partialLoadingModel, translateMock, null).leading).toHaveLength(0)
  })

  it('keeps locked height unchanged and shows scan progress on the Rescan button without native disabled blocking hover', () => {
    const rescan = vi.fn()
    const idleModel = makeModel({
      repos: [makeRepo('app'), makeRepo('web')],
      scan: makeScan({ scanning: false, scanProgress: null, rescan })
    })
    const scanningModel = makeModel({
      repos: [makeRepo('app'), makeRepo('web')],
      scan: makeScan({ scanning: true, scanProgress: 3, rescan })
    })

    expect(isBackgroundRepositoriesScan(scanningModel)).toBe(true)
    expect(scanNotices(scanningModel, translateMock, null).leading).toHaveLength(0)

    const idleSpec = renderHook(() =>
      useRepositoriesPaneSpec({ model: idleModel, refreshRepo: async () => {} })
    )
    const scanningSpec = renderHook(() =>
      useRepositoriesPaneSpec({ model: scanningModel, refreshRepo: async () => {} })
    )

    expect(scanningSpec.result.current.lockedBodyPx).toBe(idleSpec.result.current.lockedBodyPx)

    const { getByTestId } = render(
      <TooltipProvider>{scanningSpec.result.current.actions}</TooltipProvider>
    )
    const button = getByTestId('scm-repos-rescan')
    expect(button.getAttribute('aria-label')).toBe('Scanning repositories… 3')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)

    fireEvent.click(button)
    expect(rescan).not.toHaveBeenCalled()
  })
})
