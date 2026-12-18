import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LAYOUT_CACHE_ORACLE_ENV } from '../../../../../shared/workspace-layout/layout-cache-oracle-diff'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import {
  buildLayoutFrameStorePatch,
  type LayoutFrameStoreState
} from './workspace-layout-frame-store-patch'
import { buildLayoutFrameSlices, type LayoutFrameSlices } from './workspace-layout-frame-slices'
import {
  publishWorkspaceLayout,
  type PublishedWorkspaceLayout
} from '../../../../../shared/workspace-layout/published-layout/workspace-layout-published'
import { projectLayoutGroups } from '../../../../../shared/workspace-layout/client-views/workspace-layout-group-projection'
import { emptyLayoutBeside } from '../../../../../shared/workspace-layout/invariants/workspace-layout-model-rules'
import { saveWorkspaceLayout } from '../../../../../shared/workspace-layout/persistence/workspace-layout-save'
import { applyLayoutCommand } from '../../../../../shared/workspace-layout/workspace-layout-commands'
import type { LayoutCommand } from '../../../../../shared/workspace-layout/workspace-layout-command-types'
import type { WorkspaceLayoutModel } from '../../../../../shared/workspace-layout/workspace-layout-model'
import { editorTabContent } from '../../slices/editor/tabs/editor-tab-open-through-layout-owner'
import { fileComparisonTransferOf } from '../../slices/editor/tabs/open-file-layout-view'
import { retainedComparisonReads } from '@/components/editor/loading/retained-comparison-reads'
import { WindowComparisonTransfers } from '../../../../../shared/window-ownership/window-comparison-transfers'
import { workspaceIdentityOf } from '../../../../../shared/window-ownership/window-claims'
import {
  applyWorkspaceLayoutRecordChange,
  diffPublishedLayouts,
  indexPublishedLayout
} from '../../../../../shared/workspace-layout/published-layout/workspace-layout-records'
import { readWorkspaceLayoutStreamFrame } from '../../../../../shared/workspace-layout/published-layout/workspace-layout-stream-frames'
import type { FileComparison, OpenFile } from '../../slices/editor/types/open-file'
import type { DroppedTabRecordsState } from './frame-dropped-terminal-tab-records'
import {
  readRecordChanges,
  readTabMapChanges
} from '../../record-transitions/keyed-record-change-reads'

beforeEach(() => {
  vi.stubEnv(LAYOUT_CACHE_ORACLE_ENV, '1')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const tab = (id: string, worktreeId: string): TerminalTab =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only id and worktreeId are read by the patch's binding retirement.
  ({ id, worktreeId, ptyId: null, title: id }) as TerminalTab

function storeState(
  tabsByWorktree: Record<string, TerminalTab[]>
): LayoutFrameStoreState & DroppedTabRecordsState {
  return {
    tabsByWorktree,
    unifiedTabsByWorktree: {},
    groupsByWorktree: {},
    layoutByWorktree: {},
    activeGroupIdByWorktree: {},
    activeTabIdByWorktree: {},
    activeFileIdByWorktree: {},
    activeBrowserTabIdByWorktree: {},
    activeTabTypeByWorktree: {},
    browserTabsByWorktree: {},
    terminalLayoutsByTabId: {},
    ptyIdsByTabId: { closed: ['pty-closed'], kept: ['pty-kept'], moved: ['pty-moved'] },
    localOnlyScrollbackByTabId: { closed: { leaf: 'old output' } },
    openFiles: [],
    editorDrafts: {},
    browserPagesByWorkspace: {},
    remoteBrowserPageHandlesByPageId: {}
  }
}

function frame(tabsByWorktree: Record<string, TerminalTab[]>): LayoutFrameSlices {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the patch reads only these slices of a frame with no editors, pages or groups.
  return {
    ...storeState(tabsByWorktree),
    editorDrafts: {},
    markdownFrontmatterVisible: {}
  } as unknown as LayoutFrameSlices
}

describe('buildLayoutFrameStorePatch', () => {
  it('retires the window binding of a tab main dropped, and only that tab', () => {
    const state = storeState({
      a: [tab('closed', 'a'), tab('kept', 'a')],
      b: [tab('moved', 'b')]
    })
    const patch = buildLayoutFrameStorePatch(state, frame({ a: [tab('kept', 'a')] }), ['a'])

    expect(patch.ptyIdsByTabId).toEqual({ kept: ['pty-kept'], moved: ['pty-moved'] })
    expect(patch.localOnlyScrollbackByTabId).toEqual({})
  })

  // Order matters: a flush builds the destination ([to], new) before the source ([from], shown).
  it.each([
    [
      'a tab moved into a newly shown workspace',
      { from: [tab('moved', 'from'), tab('stays', 'from')], to: [tab('moved', 'to')] }
    ],
    ['a renamed workspace', { from: [tab('moved', 'from')], to: [tab('moved', 'to')] }]
  ])('keeps the live state of %s when its old workspace builds last', (_name, tabs) => {
    const layout = {
      root: { type: 'leaf' as const, leafId: 'leaf' },
      activeLeafId: 'leaf',
      expandedLeafId: null,
      ptyIdsByLeafId: { leaf: 'pty-moved' }
    }
    const page = { id: 'page-1', workspaceId: 'browser-moved', url: 'https://example.com' }
    const browserTab = { id: 'browser-moved', worktreeId: 'from' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: browser records with only the ids and fields the patch reads.
    const state = {
      ...storeState(tabs),
      terminalLayoutsByTabId: { moved: layout },
      browserTabsByWorktree: { from: [browserTab], to: [{ ...browserTab, worktreeId: 'to' }] },
      browserPagesByWorkspace: { 'browser-moved': [page] }
    } as unknown as LayoutFrameStoreState & DroppedTabRecordsState
    const fromNow = tabs.from.filter((row) => row.id !== 'moved')
    const patch = buildLayoutFrameStorePatch(
      state,
      frame(fromNow.length > 0 ? { from: fromNow } : {}),
      ['from']
    )
    const after = { ...state, ...patch }

    expect(after.terminalLayoutsByTabId.moved).toEqual(layout)
    expect(after.ptyIdsByTabId.moved).toEqual(['pty-moved'])
    expect(after.browserPagesByWorkspace['browser-moved']).toEqual([page])
  })

  // Readers update only what a write names; a full resync would rescan every workspace per frame.
  it('names only the framed workspace and its changed rows in every slice it writes', () => {
    const others = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`w${i}`, [tab(`t${i}`, `w${i}`)]])
    )
    const layout = (leafId: string) => ({
      root: { type: 'leaf' as const, leafId },
      activeLeafId: leafId,
      expandedLeafId: null
    })
    const state = {
      ...storeState({ ...others, a: [tab('a1', 'a'), tab('a2', 'a')] }),
      activeTabIdByWorktree: {
        ...Object.fromEntries(Object.keys(others).map((k) => [k, k])),
        a: 'a1'
      },
      terminalLayoutsByTabId: { a1: layout('l1'), a2: layout('l2'), t0: layout('l0') }
    }
    const renamed = { ...tab('a1', 'a'), title: 'renamed' }
    const built = {
      ...frame({ a: [renamed, tab('a2', 'a')] }),
      activeTabIdByWorktree: { a: 'a2' },
      terminalLayoutsByTabId: { a1: layout('l1'), a2: layout('l2b') }
    }
    const patch = buildLayoutFrameStorePatch(state, built, ['a'])

    expect(Object.keys(patch).sort()).toEqual(
      ['activeTabIdByWorktree', 'tabsByWorktree', 'terminalLayoutsByTabId'].sort()
    )
    const tabs = readTabMapChanges(patch.tabsByWorktree!, state.tabsByWorktree)
    expect(tabs?.kind === 'addressed' && [[...tabs.workspaceIds], [...tabs.tabIds]]).toEqual([
      ['a'],
      ['a1']
    ])
    const active = readRecordChanges(patch.activeTabIdByWorktree!, state.activeTabIdByWorktree)
    expect(active?.kind === 'addressed' && [...active.keys]).toEqual(['a'])
    const layouts = readRecordChanges(patch.terminalLayoutsByTabId!, state.terminalLayoutsByTabId)
    expect(layouts?.kind === 'addressed' && [...layouts.keys]).toEqual(['a2'])
  })
})

it.each([true, false])('round trips a lost comparison side (dirty: %s)', (rightDirty) => {
  const wt = 'repo::/wt'
  const left: FileComparison['left'] = {
    worktreeId: 'other::/remote',
    filePath: '/remote/a.ts',
    relativePath: 'a.ts',
    language: 'typescript',
    runtimeEnvironmentId: 'paired',
    operationProvenance: {
      ownershipProjection: 'qualified',
      generation: {
        route: { executionHostId: 'runtime:paired', runtimeEnvironmentId: 'paired' },
        runtimeConnectionGeneration: 3,
        runtimePairingRevision: 2,
        runtimeSshGeneration: null,
        nestedSshGeneration: null,
        directSshGeneration: null
      }
    }
  }
  const right: FileComparison['right'] = {
    ...left,
    worktreeId: wt,
    filePath: '/wt/a.ts',
    runtimeEnvironmentId: null,
    operationProvenance: {
      ownershipProjection: 'explicit',
      generation: {
        route: { executionHostId: 'local', runtimeEnvironmentId: null },
        runtimeConnectionGeneration: null,
        runtimePairingRevision: undefined,
        runtimeSshGeneration: null,
        nestedSshGeneration: null,
        directSshGeneration: null
      }
    }
  }
  const working: OpenFile = { ...right, id: right.filePath, mode: 'edit', isDirty: false }
  const revision: OpenFile = {
    ...working,
    id: `${wt}::revision::/wt::abcdef0::old/a.ts`,
    readOnly: true,
    gitRevision: {
      oid: 'abcdef0',
      path: 'old/a.ts',
      git: { target: { kind: 'local' }, worktreeId: 'nested-repo-selector', worktreePath: '/wt' }
    }
  }
  const comparison: OpenFile = {
    ...working,
    id: 'file-comparison:left-right',
    mode: 'diff',
    readOnly: true,
    fileComparison: { left, right }
  }
  const beside = emptyLayoutBeside()
  let layout: WorkspaceLayoutModel = {
    hostId: 'local',
    workspaces: {},
    records: {},
    legacy: { terminalRowOwners: {} }
  }
  let nextId = 0
  const apply = (command: LayoutCommand) => {
    const result = applyLayoutCommand(layout, command, {
      mintId: () => `id-${++nextId}`,
      mintLeafId: () => '00000000-0000-4000-8000-000000000001',
      now: () => 1
    })
    if (!result.ok) {
      throw new Error(`${command.type}: ${result.code}`)
    }
    layout = result.model
  }
  for (const file of [working, revision, comparison]) {
    apply({
      type: 'openEditorTab',
      workspace: wt,
      tabId: file.id,
      fileId: file.id,
      contentType: file.mode === 'diff' ? 'diff' : 'editor',
      ...editorTabContent(file)
    })
  }
  const draw = (published: PublishedWorkspaceLayout) =>
    buildLayoutFrameSlices({
      layouts: { [wt]: published },
      facts: beside.facts,
      view: beside.desktopView
    })
  const before = draw(publishWorkspaceLayout(layout.workspaces[wt]!, 'local'))
  const empty = storeState({})
  const source = { ...empty, ...buildLayoutFrameStorePatch(empty, before, [wt]) }
  const leftView = source.openFiles.find((file) => file.comparisonView?.side === 'left')!
  const rightView = source.openFiles.find((file) => file.comparisonView?.side === 'right')!
  leftView.filePath = '/remote/renamed.ts'
  leftView.relativePath = 'renamed.ts'
  leftView.operationProvenance = {
    ...left.operationProvenance,
    expectedSshConnectionGeneration: 7,
    generation: {
      ...left.operationProvenance.generation,
      authority: { endpoint: { kind: 'environment', environmentId: 'paired' }, at: 'ssh:target' },
      nestedSshGeneration: 12345
    }
  }
  leftView.isDirty = true
  leftView.lastKnownDiskSignature = 'left baseline'
  rightView.isDirty = rightDirty
  rightView.lastKnownDiskSignature = 'right baseline'
  const rightSource = source.openFiles.find((file) => file.id === comparison.id)!.fileComparison!
    .right
  retainedComparisonReads.set(rightSource, {
    request: { side: rightSource, id: rightView.id, filePath: rightView.filePath },
    attempt: 0,
    content: { content: 'original right text\n', isBinary: false },
    signature: 'right baseline'
  })
  rightView.comparisonView!.sourceLost = true
  rightView.comparisonSourceLost = rightView.id
  source.editorDrafts = {
    [leftView.id]: 'left draft',
    ...(rightDirty ? { [rightView.id]: '' } : {})
  }
  const transfers = new WindowComparisonTransfers()
  const stage = (id: string, from: string, state: LayoutFrameStoreState) => {
    const parent = state.openFiles.find((file) => file.id === comparison.id)!
    const workspace = workspaceIdentityOf('local', wt)
    transfers.prepare({ transferId: id, workspaces: [workspace], tabIds: [comparison.id] }, from, {
      ownerOfTab: () => from
    })([
      {
        workspace,
        tabId: comparison.id,
        sides: fileComparisonTransferOf(parent, state.openFiles, state.editorDrafts!)!
      }
    ])
  }
  stage('move-out', 'main', source)
  const sourceGroup = layout.workspaces[wt]!.groups[0]!.id
  apply({
    type: 'splitGroup',
    workspace: wt,
    tabId: revision.id,
    besideGroupId: sourceGroup,
    direction: 'right'
  })
  const targetGroup = layout.workspaces[wt]!.groups.find((group) =>
    group.tabOrder.includes(revision.id)
  )!.id
  apply({
    type: 'moveTabs',
    workspace: wt,
    toGroupId: targetGroup,
    moves: [{ tabId: comparison.id, index: 1 }]
  })

  const full = publishWorkspaceLayout(layout.workspaces[wt]!, 'local')
  const targetFrame = projectLayoutGroups(full, new Set([targetGroup]))
  expect(targetFrame.editorFiles).toEqual([])
  const snapshot = { type: 'snapshot' as const, workspaces: [{ key: wt, layout: targetFrame }] }
  const projected = readWorkspaceLayoutStreamFrame(
    JSON.parse(JSON.stringify(transfers.project(snapshot, 'pop-out', undefined)))
  )
  if (projected?.type !== 'snapshot') {
    throw new Error('expected receiving window snapshot')
  }
  const patch = buildLayoutFrameStorePatch(empty, draw(projected.workspaces[0]!.layout), [wt])
  expect(patch.unifiedTabsByWorktree?.[wt]?.map((tab) => tab.entityId)).toEqual([
    revision.id,
    comparison.id
  ])
  const files = patch.openFiles!
  expect(files).toHaveLength(4)
  expect(files[0]).toMatchObject({
    id: revision.id,
    readOnly: true,
    gitRevision: revision.gitRevision
  })
  expect(files[1]).toMatchObject({
    id: comparison.id,
    mode: 'diff',
    fileComparison: { left: { filePath: '/remote/renamed.ts' }, right: { filePath: '/wt/a.ts' } }
  })
  const [popLeft, popRight] = [files[2]!, files[3]!]
  expect(popLeft).toMatchObject({
    filePath: '/remote/renamed.ts',
    isDirty: true,
    lastKnownDiskSignature: 'left baseline',
    operationProvenance: { expectedSshConnectionGeneration: 7 },
    comparisonView: { comparisonId: comparison.id, side: 'left' }
  })
  expect(popLeft.operationProvenance?.generation.nestedSshGeneration).not.toBe(12345)
  expect(files[1]?.fileComparison?.left.operationProvenance).toBe(popLeft.operationProvenance)
  expect(popRight).toMatchObject({
    isDirty: rightDirty,
    lastKnownDiskSignature: 'right baseline',
    comparisonSourceLost: rightView.id,
    comparisonLostText: 'original right text\n',
    comparisonView: { comparisonId: comparison.id, side: 'right', sourceLost: true }
  })
  expect(patch.editorDrafts).toEqual({
    [popLeft.id]: 'left draft',
    ...(rightDirty ? { [popRight.id]: '' } : {})
  })
  expect(
    buildLayoutFrameStorePatch({ ...empty, ...patch }, draw(targetFrame), [wt]).openFiles
  ).toBeUndefined()
  const sourceFrame = projectLayoutGroups(full, new Set([sourceGroup]))
  const main = { ...source, ...buildLayoutFrameStorePatch(source, draw(sourceFrame), [wt]) }
  expect(main.openFiles).toMatchObject([{ id: working.id, filePath: working.filePath }])
  expect(main.editorDrafts).toEqual({})

  // Closing the pop-out returns its tab into main's existing group via a records frame.
  const popOut = {
    ...empty,
    ...patch,
    editorDrafts: { ...patch.editorDrafts, [popLeft.id]: 'edited in pop-out' }
  }
  stage('return', 'pop-out', popOut)
  apply({
    type: 'moveTabs',
    workspace: wt,
    toGroupId: sourceGroup,
    moves: [{ tabId: comparison.id, index: 1 }]
  })
  const mainAfter = projectLayoutGroups(
    publishWorkspaceLayout(layout.workspaces[wt]!, 'local'),
    new Set([sourceGroup])
  )
  const change = diffPublishedLayouts(
    wt,
    indexPublishedLayout(sourceFrame),
    indexPublishedLayout(mainAfter),
    mainAfter
  )!
  const returned = readWorkspaceLayoutStreamFrame(
    JSON.parse(
      JSON.stringify(
        transfers.project(
          {
            type: 'records',
            epoch: 'desktop',
            seq: 2,
            workspaces: [change]
          },
          'main',
          undefined
        )
      )
    )
  )
  if (returned?.type !== 'records') {
    throw new Error('expected return records frame')
  }
  const mainPatch = buildLayoutFrameStorePatch(
    main,
    draw(applyWorkspaceLayoutRecordChange(sourceFrame, returned.workspaces[0]!)!),
    [wt]
  )
  const returnedLeft = mainPatch.openFiles!.find((file) => file.comparisonView?.side === 'left')!
  const returnedRight = mainPatch.openFiles!.find((file) => file.comparisonView?.side === 'right')!
  expect(returnedLeft.filePath).toBe('/remote/renamed.ts')
  expect(returnedLeft.lastKnownDiskSignature).toBe('left baseline')
  expect(returnedRight).toMatchObject({
    isDirty: rightDirty,
    comparisonSourceLost: rightView.id,
    comparisonLostText: 'original right text\n'
  })
  expect(mainPatch.editorDrafts).toEqual({
    [returnedLeft.id]: 'edited in pop-out',
    ...(rightDirty ? { [returnedRight.id]: '' } : {})
  })
  expect(saveWorkspaceLayout({ ...beside, layout }).openFilesByWorktree).toEqual({
    [wt]: [
      {
        worktreeId: wt,
        filePath: working.filePath,
        relativePath: 'a.ts',
        language: 'typescript',
        runtimeEnvironmentId: null
      }
    ]
  })
})

const returnCases = [
  'clean',
  'inherited',
  'independent',
  'renamed',
  'returned to baseline',
  'different disk baseline',
  'independent edit before baseline return',
  'lost before baseline return',
  'lost',
  'already lost'
] as const

it.each(returnCases)('merges a returning split comparison: %s', (scenario) => {
  const wt = 'repo::/wt'
  const comparisonId = 'comparison'
  const left = {
    filePath: '/wt/left.txt',
    relativePath: 'left.txt',
    worktreeId: wt,
    language: 'plaintext',
    runtimeEnvironmentId: null,
    operationProvenance: {
      ownershipProjection: 'explicit' as const,
      generation: {
        route: { executionHostId: 'local' as const, runtimeEnvironmentId: null },
        runtimeConnectionGeneration: null,
        runtimePairingRevision: undefined,
        runtimeSshGeneration: null,
        nestedSshGeneration: null,
        directSshGeneration: null
      }
    }
  }
  const renamed = scenario === 'renamed'
  const right: FileComparison['right'] = {
    ...left,
    filePath: '/wt/right.txt',
    relativePath: 'right.txt',
    ...(renamed && {
      operationProvenance: {
        ...left.operationProvenance,
        expectedSshConnectionGeneration: 17,
        generation: {
          ...left.operationProvenance.generation,
          route: { executionHostId: 'ssh:target', runtimeEnvironmentId: null }
        }
      }
    })
  }
  const row = {
    id: 'staying',
    entityId: comparisonId,
    kind: 'diff' as const,
    executionHostId: 'local' as const,
    createdAt: 1,
    customTitle: null,
    color: null,
    editorView: {
      file: right,
      view: { mode: 'diff' as const, fileComparison: { left, right } }
    }
  }
  const full: PublishedWorkspaceLayout = {
    worktreeId: wt,
    groups: [
      { id: 'group-a', tabIds: ['staying'] },
      { id: 'group-b', tabIds: ['returning'] }
    ],
    groupLayout: {
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', groupId: 'group-a' },
      second: { type: 'leaf', groupId: 'group-b' }
    },
    tabs: [row, { ...row, id: 'returning' }],
    editorFiles: [],
    browserTabs: []
  }
  const beside = emptyLayoutBeside()
  const draw = (layout: PublishedWorkspaceLayout) =>
    buildLayoutFrameSlices({
      layouts: { [wt]: layout },
      facts: beside.facts,
      view: beside.desktopView
    })
  const empty = storeState({})
  const before = projectLayoutGroups(full, new Set(['group-a']))
  const receiving = { ...empty, ...buildLayoutFrameStorePatch(empty, draw(before), [wt]) }
  const leftView = receiving.openFiles.find((file) => file.comparisonView?.side === 'left')!
  const rightView = receiving.openFiles.find((file) => file.comparisonView?.side === 'right')!
  rightView.lastKnownDiskSignature = 'original baseline'
  if (scenario !== 'clean') {
    rightView.isDirty = true
    receiving.editorDrafts = { [rightView.id]: 'inherited draft' }
  }

  const transfers = new WindowComparisonTransfers()
  const workspace = workspaceIdentityOf('local', wt)
  const project = (
    layout: PublishedWorkspaceLayout,
    from: string,
    to: string,
    store: LayoutFrameStoreState
  ) => {
    const parent = store.openFiles.find(({ id }) => id === comparisonId)!
    transfers.prepare({ transferId: from, workspaces: [workspace], tabIds: ['returning'] }, from, {
      ownerOfTab: () => from
    })([
      {
        workspace,
        tabId: 'returning',
        sides: fileComparisonTransferOf(parent, store.openFiles, store.editorDrafts!)!
      }
    ])
    const projected = transfers.project({ type: 'workspace', key: wt, layout }, to, undefined)
    if (projected.type !== 'workspace') {
      throw new Error('expected comparison workspace')
    }
    return projected.layout
  }
  const popOut = project(
    projectLayoutGroups(full, new Set(['group-b'])),
    'main',
    'child',
    receiving
  )
  const child = { ...empty, ...buildLayoutFrameStorePatch(empty, draw(popOut), [wt]) }
  const childRight = child.openFiles.find((file) => file.comparisonView?.side === 'right')!
  const clearDraft = scenario === 'returned to baseline'
  const lost =
    scenario === 'lost' || scenario === 'already lost' || scenario === 'lost before baseline return'
  const returnedClean =
    clearDraft ||
    scenario === 'different disk baseline' ||
    scenario === 'independent edit before baseline return' ||
    scenario === 'lost before baseline return'
  const independent =
    scenario === 'independent' ||
    scenario === 'independent edit before baseline return' ||
    scenario === 'lost' ||
    scenario === 'already lost'
  childRight.isDirty = !returnedClean
  child.editorDrafts = returnedClean ? {} : { [childRight.id]: 'child right draft' }
  if (scenario === 'different disk baseline') {
    childRight.lastKnownDiskSignature = 'different baseline'
  }
  if (renamed) {
    childRight.filePath = '/wt/renamed.txt'
    childRight.relativePath = 'renamed.txt'
    childRight.operationProvenance = {
      ...right.operationProvenance,
      generation: { ...right.operationProvenance.generation, directSshGeneration: 12345 }
    }
  }
  if (lost) {
    childRight.comparisonSourceLost = childRight.id
    childRight.comparisonView!.sourceLost = true
    childRight.comparisonLostText = 'latest lost text'
  }
  if (scenario === 'already lost') {
    rightView.comparisonSourceLost = rightView.id
    rightView.comparisonView!.sourceLost = true
    rightView.comparisonLostText = 'stale lost text'
  }
  leftView.isDirty = true
  receiving.editorDrafts = { ...receiving.editorDrafts, [leftView.id]: 'receiver left draft' }
  if (independent) {
    receiving.editorDrafts[rightView.id] = 'receiver right draft'
  }

  const carried = project(full, 'child', 'main', child)
  expect(carried.tabs[0]?.fileComparisonTransfer).toBeUndefined()
  const patch = buildLayoutFrameStorePatch(receiving, draw(carried), [wt])
  const after = { ...receiving, ...patch }
  expect(after.unifiedTabsByWorktree[wt]?.map(({ id }) => id)).toEqual(['staying', 'returning'])
  const receivedRight = after.openFiles.find((file) => file.comparisonView?.side === 'right')!
  const expectedDraft = independent
    ? 'receiver right draft'
    : returnedClean
      ? 'inherited draft'
      : 'child right draft'
  expect(after.editorDrafts).toEqual({
    [leftView.id]: 'receiver left draft',
    ...(!clearDraft && { [receivedRight.id]: expectedDraft })
  })
  expect(receivedRight.isDirty).toBe(!clearDraft)
  expect(receivedRight.lastKnownDiskSignature).toBe('original baseline')
  if (renamed) {
    expect(receivedRight.filePath).toBe('/wt/renamed.txt')
    const parent = after.openFiles.find(({ id }) => id === comparisonId)!
    expect(parent.filePath).toBe('/wt/renamed.txt')
    expect(parent.fileComparison?.right.filePath).toBe('/wt/renamed.txt')
    expect(parent.fileComparison?.right.operationProvenance).toBe(receivedRight.operationProvenance)
    expect(receivedRight.operationProvenance).toMatchObject({
      expectedSshConnectionGeneration: 17,
      generation: { route: { executionHostId: 'ssh:target' } }
    })
    expect(receivedRight.operationProvenance?.generation.directSshGeneration).not.toBe(12345)
  }
  if (lost) {
    expect(receivedRight.comparisonView?.sourceLost).toBe(true)
    expect(receivedRight.comparisonLostText).toBe('latest lost text')
  }

  const afterClearing = {
    ...after,
    openFiles: after.openFiles.map((f) =>
      f.id === receivedRight.id ? { ...f, isDirty: false } : f
    ),
    editorDrafts: { [leftView.id]: 'receiver left draft' }
  }
  expect(
    buildLayoutFrameStorePatch(afterClearing, draw(carried), [wt]).editorDrafts
  ).toBeUndefined()
})

describe('buildLayoutFrameSlices group fallback selection', () => {
  const layoutWithTwoSurvivingTabs = (worktreeId: string): PublishedWorkspaceLayout => ({
    worktreeId,
    groups: [
      { id: 'group-a', tabIds: ['tab-chat', 'tab-term-1'] },
      { id: 'group-b', tabIds: ['tab-term-2'] }
    ],
    groupLayout: {
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      first: { type: 'leaf', groupId: 'group-a' },
      second: { type: 'leaf', groupId: 'group-b' }
    },
    tabs: [
      {
        id: 'tab-chat',
        kind: 'agent-session',
        entityId: 'tab-chat',
        executionHostId: 'local',
        createdAt: 1,
        customTitle: null,
        color: null,
        isPinned: false,
        isPreview: false
      },
      {
        id: 'tab-term-1',
        kind: 'terminal',
        entityId: 'tab-term-1',
        executionHostId: 'local',
        createdAt: 2,
        customTitle: null,
        color: null,
        isPinned: false,
        isPreview: false,
        terminal: {
          root: { type: 'leaf', leafId: '00000000-0000-4000-8000-000000000001' },
          panes: [{ leafId: '00000000-0000-4000-8000-000000000001' }]
        }
      },
      {
        id: 'tab-term-2',
        kind: 'terminal',
        entityId: 'tab-term-2',
        executionHostId: 'local',
        createdAt: 3,
        customTitle: null,
        color: null,
        isPinned: false,
        isPreview: false,
        terminal: {
          root: { type: 'leaf', leafId: '00000000-0000-4000-8000-000000000002' },
          panes: [{ leafId: '00000000-0000-4000-8000-000000000002' }]
        }
      }
    ],
    editorFiles: [],
    browserTabs: []
  })

  it('picks the most recently active surviving tab instead of tabOrder[0] when a group loses its active tab', () => {
    const wt = 'repo::/wt'
    const slices = buildLayoutFrameSlices({
      layouts: { [wt]: layoutWithTwoSurvivingTabs(wt) },
      facts: {
        tabLabels: { [wt]: { 'tab-chat': 'Chat' } },
        terminalRows: {},
        scrollback: {},
        browserTabs: {},
        browserPagesByWorkspace: {},
        localOnlyScrollbackByTabId: {}
      },
      view: {
        activeRepoId: null,
        activeWorktreeId: wt,
        activeTabId: 'tab-term-2',
        activeTabIdByWorktree: { [wt]: 'tab-term-2' },
        activeGroupIdByWorktree: { [wt]: 'group-b' },
        activeFileIdByWorktree: {},
        activeBrowserTabIdByWorktree: {},
        activeTabTypeByWorktree: { [wt]: 'terminal' },
        markdownFrontmatterVisible: {},
        groups: {
          [wt]: {
            'group-a': {
              activeTabId: 'tab-term-2',
              recentTabIds: ['tab-chat', 'tab-term-1', 'tab-term-2']
            },
            'group-b': {
              activeTabId: 'tab-term-2',
              recentTabIds: ['tab-term-2']
            }
          }
        },
        lastFocusedAt: {},
        panes: {},
        editorDrafts: {}
      }
    })
    const groupA = slices.groupsByWorktree[wt]?.find((group) => group.id === 'group-a')
    expect(groupA?.activeTabId).toBe('tab-term-1')
    expect(groupA?.recentTabIds).toEqual(['tab-chat', 'tab-term-1'])
  })

  it('falls back to tabOrder[0] when a group has no surviving recentTabIds', () => {
    const wt = 'repo::/wt'
    const slices = buildLayoutFrameSlices({
      layouts: { [wt]: layoutWithTwoSurvivingTabs(wt) },
      facts: {
        tabLabels: { [wt]: { 'tab-chat': 'Chat' } },
        terminalRows: {},
        scrollback: {},
        browserTabs: {},
        browserPagesByWorkspace: {},
        localOnlyScrollbackByTabId: {}
      },
      view: {
        activeRepoId: null,
        activeWorktreeId: wt,
        activeTabId: 'tab-term-2',
        activeTabIdByWorktree: { [wt]: 'tab-term-2' },
        activeGroupIdByWorktree: { [wt]: 'group-b' },
        activeFileIdByWorktree: {},
        activeBrowserTabIdByWorktree: {},
        activeTabTypeByWorktree: { [wt]: 'terminal' },
        markdownFrontmatterVisible: {},
        groups: {
          [wt]: {
            'group-a': { activeTabId: 'tab-term-2', recentTabIds: ['tab-term-2'] },
            'group-b': { activeTabId: 'tab-term-2', recentTabIds: ['tab-term-2'] }
          }
        },
        lastFocusedAt: {},
        panes: {},
        editorDrafts: {}
      }
    })
    const groupA = slices.groupsByWorktree[wt]?.find((group) => group.id === 'group-a')
    expect(groupA?.activeTabId).toBe('tab-chat')
  })
})
