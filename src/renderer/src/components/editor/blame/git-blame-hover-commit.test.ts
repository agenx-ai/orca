// @vitest-environment happy-dom
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getIntlLocale, setRendererUiLanguage } from '@/i18n/i18n'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type * as RuntimeGitStatusClient from '@/runtime/source-control/git/runtime-git-status-client'
import type * as RuntimeGitWorkingTreeClient from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type * as RuntimeCompatibilityProbe from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as GitGraphControllersModule from '@/components/editor/git-graph/git-graph-tab-controllers'
import type * as AppHttpLinkModule from '@/lib/browser/navigation/app-http-link-open'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type {
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import type { RuntimeStatus } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  clearRuntimeCompatibilityCache,
  compatibilityEntry,
  runtimeCompatibilityChecks
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { joinPath } from '@/lib/path'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { createInlineBlameDecorations } from './git-inline-blame-decorations'
import { installGitBlameHover } from './git-blame-hover'
import {
  escapeMarkdownText,
  parseGitBlameCommandArgs,
  type GitBlameHoverCommandArgs
} from './git-blame-hover-markdown'
import type { LineBlame } from './git-blame-line-store'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn(),
  getRuntimeGitRemoteCommitUrl: vi.fn(),
  getRuntimeEnvironmentStatus: vi.fn(),
  callRuntimeRpc: vi.fn(),
  openGitGraphCommit: vi.fn(),
  openAppHttpLink: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitStatusClient>()
  return { ...actual, getRuntimeGitHistory: mocks.getRuntimeGitHistory }
})
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitWorkingTreeClient>()
  return { ...actual, getRuntimeGitRemoteCommitUrl: mocks.getRuntimeGitRemoteCommitUrl }
})
vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeCompatibilityProbe>()
  return { ...actual, getRuntimeEnvironmentStatus: mocks.getRuntimeEnvironmentStatus }
})
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeRpcCallModule>()
  return { ...actual, callRuntimeRpc: mocks.callRuntimeRpc }
})
vi.mock('@/components/editor/git-graph/git-graph-tab-controllers', async (importOriginal) => {
  const actual = await importOriginal<typeof GitGraphControllersModule>()
  return { ...actual, openGitGraphCommit: mocks.openGitGraphCommit }
})
vi.mock('@/lib/browser/navigation/app-http-link-open', async (importOriginal) => {
  const actual = await importOriginal<typeof AppHttpLinkModule>()
  return { ...actual, openAppHttpLink: mocks.openAppHttpLink }
})
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<typeof LayoutApplySendModule>()
  return {
    ...actual,
    sendLayoutApply: (
      _state: unknown,
      _worktreeId: string,
      _command: unknown,
      handlers: { asToday: () => void }
    ): boolean => {
      handlers.asToday()
      return true
    }
  }
})

const hoverProviders: Monaco.languages.HoverProvider[] = []
const createEditorListeners: ((editor: Monaco.editor.ICodeEditor) => void)[] = []
const registeredCommands = new Map<string, (...args: unknown[]) => unknown>()

const testMonaco: typeof Monaco = Object.assign(Object.create(null), {
  editor: {
    onDidCreateEditor: (listener: (editor: Monaco.editor.ICodeEditor) => void) => {
      createEditorListeners.push(listener)
      return { dispose: () => {} }
    },
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      registeredCommands.set(id, handler)
      return { dispose: () => {} }
    }
  },
  languages: {
    registerHoverProvider: (_selector: string, provider: Monaco.languages.HoverProvider) => {
      hoverProviders.push(provider)
      return { dispose: () => {} }
    }
  }
})

const FIXED_COMMIT_TIME_MS = 1_700_000_000_000
const DAY_MS = 86_400_000
const commitDetails = new Map<string, { message: string; subject?: string }>()

function historyFor(
  _git: RuntimeGitContext,
  options: GitHistoryOptions & { wakeWslDistro?: boolean }
): Promise<GitHistoryResult> {
  const refs = options?.refs
  const oid = Array.isArray(refs) ? refs[0] : ''
  const entry = commitDetails.get(oid)
  return Promise.resolve({
    items: entry
      ? [
          {
            id: oid,
            parentIds: [],
            subject: entry.subject ?? entry.message,
            message: entry.message
          }
        ]
      : [],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 1
  })
}

function fakeModel(id: string): Monaco.editor.ITextModel {
  return Object.assign(Object.create(null), {
    id,
    getLineMaxColumn: () => 120,
    getLineCount: () => 1,
    getValue: () => ''
  })
}

function setupRemoteHost(
  environmentId: string,
  hostName: string,
  capabilities: NonNullable<RuntimeStatus['capabilities']>
): { git: RuntimeGitContext; worktreeId: string; worktreePath: string } {
  const worktreeId = `repo-${environmentId}::/repo-${environmentId}`
  const worktreePath = `/repo-${environmentId}`
  const status: RuntimeStatus = {
    runtimeId: `runtime-${environmentId}`,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 0,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities
  }
  runtimeCompatibilityChecks.set(environmentId, compatibilityEntry(status))
  useAppStore.setState({
    repos: [
      {
        id: `repo-${environmentId}`,
        path: worktreePath,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: `runtime:${environmentId}`
      }
    ],
    worktreesByRepo: {
      [`repo-${environmentId}`]: [
        makeWorktree({
          id: worktreeId,
          repoId: `repo-${environmentId}`,
          path: worktreePath,
          hostId: `runtime:${environmentId}`
        })
      ]
    },
    activeWorktreeId: worktreeId,
    activeWorkspaceExecutionHostId: `runtime:${environmentId}`,
    runtimeEnvironments: [publicRuntimeEnvironment({ id: environmentId, name: hostName })],
    runtimeEnvironmentCatalogHydrated: true
  })
  return {
    git: {
      target: { kind: 'environment', environmentId },
      worktreeId,
      worktreePath
    },
    worktreeId,
    worktreePath
  }
}

function inlineElementFor(args: {
  model: Monaco.editor.ITextModel
  lineNumber: number
  line: LineBlame
  git: RuntimeGitContext
  relativePath: string
  fileId?: string
  viewStateId?: string
  currentUser?: { name: string; email: string } | null
  worktreeMtime?: number
}): { element: HTMLElement } {
  let capturedClass = ''
  const collection = {
    length: 0,
    set: (decorations: { options?: { afterContentClassName?: string } }[]) => {
      capturedClass = decorations[0]?.options?.afterContentClassName ?? ''
      collection.length = decorations.length
    },
    clear: () => {
      collection.length = 0
    }
  }
  const decorationEditor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createDecorationsCollection: () => collection,
    getContainerDomNode: () => document.body,
    getLineMaxColumn: () => 120
  })
  const decorations = createInlineBlameDecorations(decorationEditor)
  const hover = {
    fileId: args.fileId ?? 'file-1',
    viewStateId: args.viewStateId ?? 'view-1',
    target: { git: args.git, relativePath: args.relativePath }
  }
  decorations.set({
    model: args.model,
    cursorLines: new Set([args.lineNumber]),
    hiddenLines: new Set<number>(),
    hover,
    currentUser: args.currentUser,
    worktreeMtime: args.worktreeMtime,
    conflicted: false,
    lineBlameAt: (lineNumber) => (lineNumber === args.lineNumber ? args.line : null),
    indexLineAt: () => undefined
  })
  const element = document.createElement('span')
  for (const className of capturedClass.split(' ').filter(Boolean)) {
    element.classList.add(className)
  }
  return { element }
}

type CollectedBlameHovers = {
  details: Monaco.languages.Hover | null
  lineDiff: Monaco.languages.Hover | null
  all: Monaco.languages.Hover[]
}

async function collectHoversAtInline(args: {
  element: HTMLElement
  lineNumber: number
  model: Monaco.editor.ITextModel
}): Promise<CollectedBlameHovers> {
  const editor: Monaco.editor.ICodeEditor = Object.assign(Object.create(null), {
    onMouseMove: (listener: Parameters<Monaco.editor.ICodeEditor['onMouseMove']>[0]) => {
      listener(
        Object.assign(Object.create(null), {
          target: {
            element: args.element,
            position: { lineNumber: args.lineNumber, column: 1 },
            range: {
              startLineNumber: args.lineNumber,
              startColumn: 1,
              endLineNumber: args.lineNumber,
              endColumn: 2
            },
            type: 6
          }
        })
      )
      return { dispose: () => {} }
    },
    onKeyDown: () => ({ dispose: () => {} }),
    onMouseLeave: () => ({ dispose: () => {} }),
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidDispose: () => ({ dispose: () => {} }),
    getModel: () => args.model,
    getContribution: () => null
  })
  for (const listener of createEditorListeners) {
    listener(editor)
  }
  const token: Monaco.CancellationToken = Object.assign(Object.create(null), {
    isCancellationRequested: false,
    onCancellationRequested: () => ({ dispose: () => {} })
  })
  const position: Parameters<Monaco.languages.HoverProvider['provideHover']>[1] = Object.assign(
    Object.create(null),
    { lineNumber: args.lineNumber, column: 1 }
  )
  const settled = await Promise.all(
    hoverProviders.map((provider) =>
      Promise.resolve(provider.provideHover(args.model, position, token))
    )
  )
  const all = settled.filter(
    (entry): entry is Monaco.languages.Hover => entry !== null && entry !== undefined
  )
  const detailMatches = all.filter((entry) => entry.contents.length >= 2)
  const lineDiffMatches = all.filter((entry) => entry.contents.length === 1)
  expect(detailMatches.length).toBeLessThanOrEqual(1)
  expect(lineDiffMatches.length).toBeLessThanOrEqual(1)
  return {
    details: detailMatches[0] ?? null,
    lineDiff: lineDiffMatches[0] ?? null,
    all
  }
}

function blameCommandArgs(source: string, command: string, index = 0): GitBlameHoverCommandArgs {
  const escaped = command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matches = [...source.matchAll(new RegExp(`command:${escaped}\\?([^ )\\n]+)`, 'g'))]
  const encoded = matches[index]?.[1]
  if (!encoded) {
    throw new Error(`Missing command link ${command} #${index}`)
  }
  const parsed: unknown = JSON.parse(decodeURIComponent(encoded))
  if (!Array.isArray(parsed)) {
    throw new Error('Expected command args array')
  }
  const args = parseGitBlameCommandArgs(parsed[0])
  if (!args) {
    throw new Error('Invalid command args')
  }
  return args
}

function clickBlameCommand(source: string, command: string, index = 0): void {
  const args = blameCommandArgs(source, command, index)
  const handler = registeredCommands.get(command)
  if (!handler) {
    throw new Error(`Missing command ${command}`)
  }
  handler(undefined, args)
}

const ALL_CAPABILITIES: NonNullable<RuntimeStatus['capabilities']> = [
  'git.blame.v1',
  'layout.git-graph-tab.v1',
  'git.blame.revision.v1',
  'git.commitLineDiff.v1'
]

const OLD_LINE_DIFF_CAPABILITIES: NonNullable<RuntimeStatus['capabilities']> = [
  'git.blame.v1',
  'layout.git-graph-tab.v1',
  'git.blame.revision.v1'
]

const originalWindowApi = Object.getOwnPropertyDescriptor(window, 'api')

function commitLine(
  oid: string,
  options?: {
    originalLine?: number
    originalPath?: string
    previous?: { oid: string; path: string }
    author?: string
    authorEmail?: string
    authorTime?: number
    summary?: string
  }
): LineBlame {
  return {
    kind: 'commit',
    commit: {
      oid,
      author: options?.author ?? 'Ada Lovelace',
      authorEmail: options?.authorEmail ?? 'ada@example.com',
      authorTime: options?.authorTime ?? FIXED_COMMIT_TIME_MS,
      summary: options?.summary ?? 'feat: subject'
    },
    origin: {
      originalLine: options?.originalLine ?? 4,
      originalPath: options?.originalPath ?? 'src/diff.ts',
      ...(options?.previous ? { previous: options.previous } : {})
    }
  }
}

beforeAll(() => {
  installGitBlameHover(testMonaco)
})

beforeEach(async () => {
  await setRendererUiLanguage('en')
  Object.defineProperty(window, 'api', {
    value: Object.assign(Object.create(null), {
      git: { authorAvatarDataUri: () => Promise.resolve(null) }
    }),
    configurable: true,
    writable: true
  })
  mocks.getRuntimeGitHistory.mockReset().mockImplementation(historyFor)
  mocks.getRuntimeGitRemoteCommitUrl.mockReset().mockResolvedValue(null)
  mocks.getRuntimeEnvironmentStatus
    .mockReset()
    .mockImplementation(
      async (environmentId: string) =>
        runtimeCompatibilityChecks.get(environmentId)?.status ?? undefined
    )
  mocks.callRuntimeRpc.mockReset()
  mocks.openGitGraphCommit.mockReset().mockResolvedValue(undefined)
  mocks.openAppHttpLink.mockReset().mockReturnValue('orca')
})

afterEach(async () => {
  await setRendererUiLanguage('en')
  vi.useRealTimers()
  if (originalWindowApi) {
    Object.defineProperty(window, 'api', originalWindowApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
  commitDetails.clear()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  document.head.querySelectorAll('style').forEach((style) => style.remove())
})

describe('hover annotation contents', () => {
  it('shows commit details and the single-line diff together at the same annotation position', async () => {
    const { git } = setupRemoteHost('env-edit-003', 'Combined Hover Host', ALL_CAPABILITIES)
    const oid = '1000000000000000000000000000000000000003'
    const previousOid = '2000000000000000000000000000000000000003'
    const summary = 'feat: combined hover'
    const message = 'feat: combined hover\n\nBody for the combined hover'
    commitDetails.set(oid, { message, subject: summary })
    mocks.callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) => {
      if (method === 'git.commitLineDiff') {
        return { previousOid, oldLine: 'const value = 1', newLine: 'const value = 2' }
      }
      throw new Error(`Unexpected RPC ${method}`)
    })
    const line = commitLine(oid, { originalLine: 4, originalPath: 'src/diff.ts', summary })
    const model = fakeModel('model-edit-003')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/diff.ts'
    })

    const { details, lineDiff, all } = await collectHoversAtInline({
      element,
      lineNumber: 4,
      model
    })

    expect(all).toHaveLength(2)
    expect(details).not.toBeNull()
    expect(lineDiff).not.toBeNull()
    expect(details!.contents).toHaveLength(3)
    expect(details!.contents[0]!.value).toContain('Ada Lovelace')
    expect(details!.contents[1]!.value).toContain('Body for the combined hover')
    expect(details!.contents[2]!.value).toContain('command:orca.gitBlame.copySha')
    const diffMarkdown = lineDiff!.contents[0]!.value
    expect(diffMarkdown).toContain('`-const value = 1`')
    expect(diffMarkdown).toContain('`+const value = 2`')
    expect(diffMarkdown).toContain(previousOid.slice(0, 7))
    expect(diffMarkdown).toContain(oid.slice(0, 7))
    expect(diffMarkdown.match(/command:orca\.gitBlame\.showCommit\?/g)).toHaveLength(2)
    expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: 'env-edit-003' },
      'git.commitLineDiff',
      expect.objectContaining({ oid, path: 'src/diff.ts', originalLine: 4 })
    )

    const elsewhere = await collectHoversAtInline({ element, lineNumber: 5, model })
    expect(elsewhere.all).toEqual([])
  })
})

describe('commit details content and actions', () => {
  it('shows the author avatar when available and falls back to initials when the lookup misses', async () => {
    const { git } = setupRemoteHost('env-edit-004-avatar', 'Avatar Host', ALL_CAPABILITIES)
    useAppStore.setState({
      settings: { ...getDefaultSettings('/home/test'), sourceControlShowAvatars: true }
    })
    const readAvatar = vi.fn(async (email: string) =>
      email === 'ada.avatar@example.com' ? 'data:image/png;base64,QUJD' : null
    )
    Object.defineProperty(window, 'api', {
      value: Object.assign(Object.create(null), { git: { authorAvatarDataUri: readAvatar } }),
      configurable: true,
      writable: true
    })
    const oid = '1000000000000000000000000000000000000004'
    commitDetails.set(oid, { message: 'feat: avatar', subject: 'feat: avatar' })
    const line = commitLine(oid, {
      author: 'Ada Lovelace',
      authorEmail: 'Ada.Avatar@Example.com',
      summary: 'feat: avatar'
    })
    const model = fakeModel('model-edit-004-avatar')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/diff.ts'
    })

    const { details } = await collectHoversAtInline({ element, lineNumber: 4, model })

    expect(details).not.toBeNull()
    expect(readAvatar).toHaveBeenCalledWith('ada.avatar@example.com')
    const header = details!.contents[0]!.value
    expect(header).toContain('![](data:image/png;base64,QUJD|width=32,height=32)')
    expect(header).toContain('Ada Lovelace')

    const fallbackOid = '2000000000000000000000000000000000000004'
    commitDetails.set(fallbackOid, { message: 'feat: initials', subject: 'feat: initials' })
    const fallbackLine = commitLine(fallbackOid, {
      originalLine: 5,
      author: 'Grace Hopper',
      authorEmail: 'grace.initials@example.com',
      summary: 'feat: initials'
    })
    const fallbackModel = fakeModel('model-edit-004-initials')
    const { element: fallbackElement } = inlineElementFor({
      model: fallbackModel,
      lineNumber: 5,
      line: fallbackLine,
      git,
      relativePath: 'src/diff.ts'
    })
    const fallback = await collectHoversAtInline({
      element: fallbackElement,
      lineNumber: 5,
      model: fallbackModel
    })

    expect(fallback.details).not.toBeNull()
    expect(readAvatar).toHaveBeenCalledWith('grace.initials@example.com')
    const fallbackHeader = fallback.details!.contents[0]!.value
    const svgMatch = /!\[\]\(data:image\/svg\+xml;base64,([^|]+)\|width=32,height=32\)/.exec(
      fallbackHeader
    )
    expect(svgMatch).not.toBeNull()
    expect(atob(svgMatch?.[1] ?? '')).toContain('>GH</text>')
  })

  it('shows the relative and absolute commit time and the full commit message', async () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0)
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const { git } = setupRemoteHost('env-edit-004-time', 'Time Host', ALL_CAPABILITIES)
      const authorTime = now - 3 * DAY_MS
      const oid = '1000000000000000000000000000000000000005'
      const message = 'feat: timed commit\n\nBody line one\nBody line two'
      commitDetails.set(oid, { message, subject: 'feat: timed commit' })
      const line = commitLine(oid, {
        authorTime,
        summary: 'feat: timed commit'
      })
      const model = fakeModel('model-edit-004-time')
      const { element } = inlineElementFor({
        model,
        lineNumber: 4,
        line,
        git,
        relativePath: 'src/diff.ts'
      })

      const { details } = await collectHoversAtInline({ element, lineNumber: 4, model })

      expect(details).not.toBeNull()
      const header = details!.contents[0]!.value
      expect(header).toContain('3 days ago')
      const absolute = new Intl.DateTimeFormat(getIntlLocale(), {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(authorTime)
      expect(header).toContain(escapeMarkdownText(absolute))
      const messageMarkdown = details!.contents[1]!.value
      expect(messageMarkdown).toContain('Body line one')
      expect(messageMarkdown).toContain('Body line two')
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('opens the remote commit page in the owning workspace browser when the remote link is clicked', async () => {
    const { git } = setupRemoteHost('env-edit-004-remote', 'Remote Host', ALL_CAPABILITIES)
    const nestedWorktreeId = createFolderNestedGitSelector('folder:f1', 'packages/api')
    const nestedGit: RuntimeGitContext = {
      ...git,
      worktreeId: nestedWorktreeId,
      worktreePath: '/folder/packages/api'
    }
    const url = 'https://github.com/example/repo/commit/abc1234'
    mocks.getRuntimeGitRemoteCommitUrl.mockResolvedValue(url)
    const oid = '1000000000000000000000000000000000000006'
    commitDetails.set(oid, { message: 'feat: remote link', subject: 'feat: remote link' })
    const line = commitLine(oid, { summary: 'feat: remote link' })
    const model = fakeModel('model-edit-004-remote')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git: nestedGit,
      relativePath: 'src/diff.ts'
    })

    const { details } = await collectHoversAtInline({ element, lineNumber: 4, model })

    expect(details).not.toBeNull()
    const footer = details!.contents[2]!.value
    expect(footer).toContain('Open Commit on Remote')
    mocks.getRuntimeGitRemoteCommitUrl.mockClear()
    mocks.openAppHttpLink.mockClear()

    clickBlameCommand(footer, 'orca.gitBlame.openRemote')

    await vi.waitFor(() => expect(mocks.openAppHttpLink).toHaveBeenCalledTimes(1))
    expect(mocks.getRuntimeGitRemoteCommitUrl).toHaveBeenCalledWith(nestedGit, { sha: oid })
    expect(mocks.openAppHttpLink).toHaveBeenCalledWith(url, {
      worktreeId: 'folder:f1',
      destination: 'orca'
    })
  })

  it('opens the selected commit in Git Graph from details and from both line-diff revisions', async () => {
    const { git, worktreeId } = setupRemoteHost(
      'env-edit-004-graph',
      'Graph Host',
      ALL_CAPABILITIES
    )
    const oid = '1000000000000000000000000000000000000007'
    const previousOid = '2000000000000000000000000000000000000007'
    commitDetails.set(oid, { message: 'feat: graph target', subject: 'feat: graph target' })
    mocks.callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) => {
      if (method === 'git.commitLineDiff') {
        return { previousOid, oldLine: 'const before = 1', newLine: 'const after = 2' }
      }
      throw new Error(`Unexpected RPC ${method}`)
    })
    const line = commitLine(oid, {
      originalLine: 4,
      originalPath: 'src/diff.ts',
      previous: { oid: previousOid, path: 'src/old.ts' },
      summary: 'feat: graph target'
    })
    const model = fakeModel('model-edit-004-graph')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/diff.ts'
    })

    const { details, lineDiff } = await collectHoversAtInline({ element, lineNumber: 4, model })

    expect(details).not.toBeNull()
    expect(lineDiff).not.toBeNull()
    const footer = details!.contents[2]!.value
    clickBlameCommand(footer, 'orca.gitBlame.showCommit', 0)
    await vi.waitFor(() => expect(mocks.openGitGraphCommit).toHaveBeenCalledTimes(1))
    expect(mocks.openGitGraphCommit).toHaveBeenLastCalledWith(
      worktreeId,
      'runtime:env-edit-004-graph',
      oid
    )

    const diffMarkdown = lineDiff!.contents[0]!.value
    expect(blameCommandArgs(diffMarkdown, 'orca.gitBlame.showCommit', 0)).toMatchObject({
      revision: 'previous'
    })
    clickBlameCommand(diffMarkdown, 'orca.gitBlame.showCommit', 0)
    await vi.waitFor(() => expect(mocks.openGitGraphCommit).toHaveBeenCalledTimes(2))
    expect(mocks.openGitGraphCommit).toHaveBeenLastCalledWith(
      worktreeId,
      'runtime:env-edit-004-graph',
      previousOid
    )

    clickBlameCommand(diffMarkdown, 'orca.gitBlame.showCommit', 1)
    await vi.waitFor(() => expect(mocks.openGitGraphCommit).toHaveBeenCalledTimes(3))
    expect(mocks.openGitGraphCommit).toHaveBeenLastCalledWith(
      worktreeId,
      'runtime:env-edit-004-graph',
      oid
    )
  })
})

describe('old host without commitLineDiff', () => {
  it('shows only commit details and keeps its other actions when the host lacks git.commitLineDiff', async () => {
    const { git } = setupRemoteHost(
      'env-edit-006',
      'Old Line Diff Host',
      OLD_LINE_DIFF_CAPABILITIES
    )
    const oid = '1000000000000000000000000000000000000008'
    const previousOid = '2000000000000000000000000000000000000008'
    const summary = 'fix: details without line diff'
    const message = 'fix: details without line diff\n\nFull body preserved'
    commitDetails.set(oid, { message, subject: summary })
    mocks.getRuntimeGitRemoteCommitUrl.mockResolvedValue(
      'https://github.com/example/repo/commit/details-only'
    )
    const line = commitLine(oid, {
      originalLine: 4,
      originalPath: 'src/diff.ts',
      previous: { oid: previousOid, path: 'src/old.ts' },
      summary
    })
    const model = fakeModel('model-edit-006')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/diff.ts'
    })

    const { details, lineDiff } = await collectHoversAtInline({ element, lineNumber: 4, model })

    expect(lineDiff).toBeNull()
    expect(details).not.toBeNull()
    expect(details!.contents).toHaveLength(3)
    expect(details!.contents[1]!.value).toContain('Full body preserved')
    const footer = details!.contents[2]!.value
    expect(footer.match(/command:orca\.gitBlame\.showCommit\?/g)).toHaveLength(2)
    expect(footer).toContain('command:orca.gitBlame.copySha')
    expect(footer).toContain('command:orca.gitBlame.openChanges')
    expect(footer).toContain('command:orca.gitBlame.openBlamePriorToChange')
    expect(footer).toContain('command:orca.gitBlame.openRemote')
    expect(footer).not.toContain('Update Orca')
    expect(mocks.callRuntimeRpc.mock.calls.map(([, method]) => method)).not.toContain(
      'git.commitLineDiff'
    )
  })
})

describe('open changes across a rename', () => {
  it('opens changes with the original path and previous revision and reveals the original line', async () => {
    const { git, worktreeId, worktreePath } = setupRemoteHost(
      'env-edit-010',
      'Rename Host',
      ALL_CAPABILITIES
    )
    const oid = '1000000000000000000000000000000000000010'
    const previousOid = '2000000000000000000000000000000000000010'
    const summary = 'feat: rename and change'
    const message = 'feat: rename and change\n\nRename body'
    commitDetails.set(oid, { message, subject: summary })
    useAppStore.setState({
      openFiles: [
        {
          id: 'file-1',
          filePath: joinPath(worktreePath, 'src/current.ts'),
          relativePath: 'src/current.ts',
          worktreeId,
          language: 'typescript',
          isDirty: false,
          mode: 'edit'
        }
      ]
    })
    const line = commitLine(oid, {
      originalLine: 12,
      originalPath: 'src/new.ts',
      previous: { oid: previousOid, path: 'src/old.ts' },
      summary
    })
    const model = fakeModel('model-edit-010')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/current.ts'
    })

    const { details } = await collectHoversAtInline({ element, lineNumber: 4, model })

    expect(details).not.toBeNull()
    const footer = details!.contents[2]!.value
    clickBlameCommand(footer, 'orca.gitBlame.openChanges')

    await vi.waitFor(() => {
      const state = useAppStore.getState()
      expect(state.openFiles.some((file) => file.mode === 'diff')).toBe(true)
      expect(state.pendingEditorReveal).not.toBeNull()
    })
    const state = useAppStore.getState()
    const diff = state.openFiles.find((file) => file.mode === 'diff')
    expect(diff).toMatchObject({
      mode: 'diff',
      diffSource: 'commit',
      filePath: joinPath(worktreePath, 'src/new.ts'),
      relativePath: 'src/new.ts',
      branchOldPath: 'src/old.ts',
      language: 'typescript',
      commitCompare: {
        commitOid: oid,
        parentOid: previousOid,
        compareRef: oid.slice(0, 7),
        baseRef: previousOid.slice(0, 7),
        compareVersion: `${previousOid}:${oid}`,
        subject: summary,
        message
      }
    })
    expect(diff).toBeDefined()
    expect(state.pendingEditorReveal).toMatchObject({
      filePath: joinPath(worktreePath, 'src/new.ts'),
      fileId: diff!.id,
      line: 12,
      column: 1,
      matchLength: 0,
      inDiff: true
    })
    expect(typeof state.pendingEditorReveal?.viewStateId).toBe('string')
  })
})
