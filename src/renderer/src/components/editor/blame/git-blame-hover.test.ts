// @vitest-environment happy-dom
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type * as RuntimeGitStatusClient from '@/runtime/source-control/git/runtime-git-status-client'
import type * as RuntimeGitWorkingTreeClient from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type * as RuntimeGitBlameClient from '@/runtime/source-control/git/runtime-git-blame-client'
import type * as RuntimeCompatibilityProbe from '@/runtime/rpc/compatibility/runtime-compatibility-probe'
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
import { createInlineBlameDecorations } from './git-inline-blame-decorations'
import { installGitBlameHover } from './git-blame-hover'
import { formatInlineBlame } from './git-inline-blame-format'
import type { LineBlame } from './git-blame-line-store'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn(),
  getRuntimeGitRemoteCommitUrl: vi.fn(),
  getRuntimeGitCommitLineDiff: vi.fn(),
  supportsRuntimeGitRevisionBlame: vi.fn(),
  getRuntimeEnvironmentStatus: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitStatusClient>()
  return { ...actual, getRuntimeGitHistory: mocks.getRuntimeGitHistory }
})
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitWorkingTreeClient>()
  return { ...actual, getRuntimeGitRemoteCommitUrl: mocks.getRuntimeGitRemoteCommitUrl }
})
vi.mock('@/runtime/source-control/git/runtime-git-blame-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitBlameClient>()
  return {
    ...actual,
    getRuntimeGitCommitLineDiff: mocks.getRuntimeGitCommitLineDiff,
    supportsRuntimeGitRevisionBlame: mocks.supportsRuntimeGitRevisionBlame
  }
})
vi.mock('@/runtime/rpc/compatibility/runtime-compatibility-probe', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeCompatibilityProbe>()
  return { ...actual, getRuntimeEnvironmentStatus: mocks.getRuntimeEnvironmentStatus }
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

const commitMessages = new Map<string, string>()

function historyFor(
  _git: RuntimeGitContext,
  options: GitHistoryOptions & { wakeWslDistro?: boolean }
): Promise<GitHistoryResult> {
  const refs = options?.refs
  const oid = Array.isArray(refs) ? refs[0] : ''
  const message = commitMessages.get(oid) ?? ''
  return Promise.resolve({
    items: [{ id: oid, parentIds: [], subject: message, message }],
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
): { git: RuntimeGitContext } {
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
  mocks.getRuntimeEnvironmentStatus.mockResolvedValue(status)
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
    }
  }
}

function inlineElementFor(args: {
  model: Monaco.editor.ITextModel
  lineNumber: number
  line: LineBlame
  git: RuntimeGitContext
  relativePath: string
  currentUser?: { name: string; email: string } | null
  worktreeMtime?: number
}): { element: HTMLElement; styleText: string } {
  let styleText = ''
  const collection = {
    length: 0,
    set: (decorations: { options?: { afterContentClassName?: string } }[]) => {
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
  let capturedClass = ''
  const originalSet = collection.set
  collection.set = (entries: { options?: { afterContentClassName?: string } }[]) => {
    capturedClass = entries[0]?.options?.afterContentClassName ?? ''
    originalSet(entries)
  }
  const hover = {
    fileId: 'file-1',
    viewStateId: 'view-1',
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
  styleText = document.head.querySelector('style')?.textContent ?? ''
  return { element, styleText }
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

beforeAll(() => {
  installGitBlameHover(testMonaco)
})

const originalWindowApi = Object.getOwnPropertyDescriptor(window, 'api')

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    value: Object.assign(Object.create(null), {
      git: { authorAvatarDataUri: () => Promise.resolve(null) }
    }),
    configurable: true,
    writable: true
  })
  mocks.getRuntimeGitHistory.mockImplementation(historyFor)
  mocks.getRuntimeGitRemoteCommitUrl.mockResolvedValue(null)
  mocks.getRuntimeGitCommitLineDiff.mockResolvedValue(null)
  mocks.supportsRuntimeGitRevisionBlame.mockResolvedValue(true)
  mocks.getRuntimeEnvironmentStatus.mockReset()
})

afterEach(async () => {
  await setRendererUiLanguage('en')
  if (originalWindowApi) {
    Object.defineProperty(window, 'api', originalWindowApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
  commitMessages.clear()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  document.head.querySelectorAll('style').forEach((style) => style.remove())
})

describe('git blame hover host capabilities', () => {
  it('renders SHA as a plain code span, hides the Git Graph entry, and shows an upgrade notice for the owning host when Git Graph is unsupported', async () => {
    const { git } = setupRemoteHost('env-old', 'Old Build Host', ['git.blame.v1'])
    const oid = '1111111111111111111111111111111111111111'
    const summary = 'fix: old host hover'
    commitMessages.set(oid, summary)
    const line: LineBlame = {
      kind: 'commit',
      commit: {
        oid,
        author: 'Ada Lovelace',
        authorEmail: 'ada@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 60_000,
        summary
      },
      origin: { originalLine: 3, originalPath: 'src/app.ts' }
    }
    const model = fakeModel('model-edit-005-old')
    const { element } = inlineElementFor({
      model,
      lineNumber: 4,
      line,
      git,
      relativePath: 'src/app.ts'
    })
    const { details, lineDiff } = await collectHoversAtInline({ element, lineNumber: 4, model })
    expect(details).not.toBeNull()
    expect(lineDiff).toBeNull()
    const footer = details!.contents[2]!.value
    expect(footer).not.toContain('command:orca.gitBlame.showCommit')
    expect(footer).not.toContain('Open in Git Graph')
    expect(footer).not.toContain('codicon-git-branch')
    expect(footer).toContain('`1111111`')
    expect(footer).toContain('command:orca.gitBlame.copySha')
    expect(footer).toContain('Update Orca on Old Build Host to open the Git Graph')
  })

  it('links SHA and Git Graph when the owning host supports Git Graph', async () => {
    const { git } = setupRemoteHost('env-new', 'New Build Host', [
      'git.blame.v1',
      'layout.git-graph-tab.v1'
    ])
    const oid = '2222222222222222222222222222222222222222'
    const summary = 'fix: new host hover'
    commitMessages.set(oid, summary)
    const line: LineBlame = {
      kind: 'commit',
      commit: {
        oid,
        author: 'Grace Hopper',
        authorEmail: 'grace@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 60_000,
        summary
      },
      origin: { originalLine: 2, originalPath: 'src/app.ts' }
    }
    const model = fakeModel('model-edit-005-new')
    const { element } = inlineElementFor({
      model,
      lineNumber: 2,
      line,
      git,
      relativePath: 'src/app.ts'
    })
    const { details } = await collectHoversAtInline({ element, lineNumber: 2, model })
    expect(details).not.toBeNull()
    const footer = details!.contents[2]!.value
    expect(footer.match(/command:orca\.gitBlame\.showCommit\?/g)).toHaveLength(2)
    expect(footer).toContain('codicon-git-branch')
    expect(footer).toContain('Open in Git Graph')
    expect(footer).not.toContain('Update Orca')
  })

  it('renders line-diff hover SHAs as plain code spans without command links when Git Graph is unsupported and omits Open Changes when worktreeId is absent', async () => {
    const previousOid = 'aaaa111111111111111111111111111111111111'
    mocks.getRuntimeGitCommitLineDiff.mockResolvedValue({
      previousOid,
      oldLine: 'const value = 1',
      newLine: 'const value = 2'
    })

    const { git: oldGit } = setupRemoteHost('env-old-diff', 'Old Diff Host', ['git.blame.v1'])
    const oldOid = '4444444444444444444444444444444444444444'
    commitMessages.set(oldOid, 'fix: old line diff')
    const oldLine: LineBlame = {
      kind: 'commit',
      commit: {
        oid: oldOid,
        author: 'Ada Lovelace',
        authorEmail: 'ada@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 60_000,
        summary: 'fix: old line diff'
      },
      origin: { originalLine: 5, originalPath: 'src/diff.ts' }
    }

    const noOpenChangesModel = fakeModel('model-edit-005-line-diff-no-worktree')
    const { element: noOpenChangesElement } = inlineElementFor({
      model: noOpenChangesModel,
      lineNumber: 5,
      line: oldLine,
      git: { ...oldGit, worktreeId: null },
      relativePath: 'src/diff.ts'
    })
    const noOpenChangesResult = await collectHoversAtInline({
      element: noOpenChangesElement,
      lineNumber: 5,
      model: noOpenChangesModel
    })
    expect(noOpenChangesResult.lineDiff).not.toBeNull()
    const noOpenChangesMd = noOpenChangesResult.lineDiff!.contents[0]!.value
    expect(noOpenChangesMd).toContain('`-const value = 1`')
    expect(noOpenChangesMd).toContain('`+const value = 2`')
    expect(noOpenChangesMd).toContain('Changes `aaaa111` ⟷ `4444444`')
    expect(noOpenChangesMd).not.toContain('command:')
    expect(noOpenChangesMd).not.toContain('Open Changes')
    expect(noOpenChangesMd).not.toContain('codicon-compare-changes')

    const oldWithWorktreeModel = fakeModel('model-edit-005-line-diff-old-worktree')
    const { element: oldWithWorktreeElement } = inlineElementFor({
      model: oldWithWorktreeModel,
      lineNumber: 5,
      line: oldLine,
      git: oldGit,
      relativePath: 'src/diff.ts'
    })
    const oldWithWorktreeResult = await collectHoversAtInline({
      element: oldWithWorktreeElement,
      lineNumber: 5,
      model: oldWithWorktreeModel
    })
    expect(oldWithWorktreeResult.lineDiff).not.toBeNull()
    const oldWithWorktreeMd = oldWithWorktreeResult.lineDiff!.contents[0]!.value
    expect(oldWithWorktreeMd).toContain('Changes `aaaa111` ⟷ `4444444`')
    expect(oldWithWorktreeMd).not.toContain('command:orca.gitBlame.showCommit')
    expect(oldWithWorktreeMd).toContain('command:orca.gitBlame.openChanges')

    const { git: newGit } = setupRemoteHost('env-new-diff', 'New Diff Host', [
      'git.blame.v1',
      'layout.git-graph-tab.v1'
    ])
    const newOid = '5555555555555555555555555555555555555555'
    commitMessages.set(newOid, 'fix: new line diff')
    const newLine: LineBlame = {
      kind: 'commit',
      commit: {
        oid: newOid,
        author: 'Grace Hopper',
        authorEmail: 'grace@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 60_000,
        summary: 'fix: new line diff'
      },
      origin: { originalLine: 6, originalPath: 'src/diff.ts' }
    }
    const newModel = fakeModel('model-edit-005-line-diff-new')
    const { element: newElement } = inlineElementFor({
      model: newModel,
      lineNumber: 6,
      line: newLine,
      git: newGit,
      relativePath: 'src/diff.ts'
    })
    const newResult = await collectHoversAtInline({
      element: newElement,
      lineNumber: 6,
      model: newModel
    })
    expect(newResult.lineDiff).not.toBeNull()
    const newMd = newResult.lineDiff!.contents[0]!.value
    expect(newMd).toContain('`-const value = 1`')
    expect(newMd).toContain('`+const value = 2`')
    expect(newMd.match(/command:orca\.gitBlame\.showCommit\?/g)).toHaveLength(2)
    expect(newMd).not.toContain('`aaaa111`')
    expect(newMd).not.toContain('`5555555`')
    expect(newMd).toContain('command:orca.gitBlame.openChanges')
  })
})

describe('git blame emoji formatting', () => {
  it('expands valid shortcodes and preserves invalid ones in both inline blame and hover message', async () => {
    const { git } = setupRemoteHost('env-emoji', 'Emoji Host', [
      'git.blame.v1',
      'layout.git-graph-tab.v1'
    ])
    const oid = '3333333333333333333333333333333333333333'
    const summary = 'feat: :rocket: launch :bug: fix :not_a_real_shortcode:'
    commitMessages.set(oid, summary)
    const line: LineBlame = {
      kind: 'commit',
      commit: {
        oid,
        author: 'Linus T.',
        authorEmail: 'linus@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 60_000,
        summary
      },
      origin: { originalLine: 1, originalPath: 'src/emoji.ts' }
    }
    const inlineText = formatInlineBlame(line, undefined, 'uncommitted')
    expect(inlineText).toContain('🚀')
    expect(inlineText).toContain('🐛')
    expect(inlineText).toContain(':not_a_real_shortcode:')
    expect(inlineText).not.toContain(':rocket:')
    expect(inlineText).not.toContain(':bug:')

    const model = fakeModel('model-edit-015')
    const { element, styleText } = inlineElementFor({
      model,
      lineNumber: 1,
      line,
      git,
      relativePath: 'src/emoji.ts'
    })
    expect(styleText).toContain('🚀')
    expect(styleText).toContain('🐛')
    expect(styleText).toContain(':not_a_real_shortcode:')

    const { details } = await collectHoversAtInline({ element, lineNumber: 1, model })
    expect(details).not.toBeNull()
    const message = details!.contents[1]!.value
    expect(message).toContain('🚀')
    expect(message).toContain('🐛')
    expect(message).toContain(':not_a_real_shortcode:')
    expect(message).not.toContain(':rocket:')
    expect(message).not.toContain(':bug:')
  })
})

describe('git blame hover language switching', () => {
  it('refreshes author hover, uncommitted line copy, and prior-blame action copy between English and Chinese', async () => {
    const { git } = setupRemoteHost('env-lang-004', 'Lang Host', [
      'git.blame.v1',
      'layout.git-graph-tab.v1'
    ])
    const oid = '6666666666666666666666666666666666666666'
    const summary = 'fix: language switch'
    commitMessages.set(oid, summary)
    mocks.supportsRuntimeGitRevisionBlame.mockResolvedValue(false)
    const currentUser = { name: 'Ada Lovelace', email: 'ada@example.com' }
    const line: LineBlame = {
      kind: 'commit',
      commit: {
        oid,
        author: 'Ada Lovelace',
        authorEmail: 'ada@example.com',
        authorTime: FIXED_COMMIT_TIME_MS - 3 * 86_400_000,
        summary
      },
      origin: { originalLine: 1, originalPath: 'src/app.ts' }
    }
    const model = fakeModel('model-lang-004')
    const { element } = inlineElementFor({
      model,
      lineNumber: 1,
      line,
      git,
      relativePath: 'src/app.ts',
      currentUser
    })

    await setRendererUiLanguage('en')
    const en = await collectHoversAtInline({ element, lineNumber: 1, model })
    expect(en.details).not.toBeNull()
    expect(en.details!.contents[0]!.value).toContain('**You**')
    const enFooter = en.details!.contents[2]!.value
    expect(enFooter).toContain('Open Changes with Previous Revision')
    expect(enFooter).toContain(
      'Open Blame Prior to this Change (Update Orca on Lang Host to open blame prior to this change)'
    )

    const uncommittedModel = fakeModel('model-lang-004-uncommitted')
    const uncommitted = inlineElementFor({
      model: uncommittedModel,
      lineNumber: 1,
      line: { kind: 'uncommitted' },
      git,
      relativePath: 'src/app.ts',
      currentUser,
      worktreeMtime: FIXED_COMMIT_TIME_MS - 5 * 60_000
    })
    const uncommittedEn = await collectHoversAtInline({
      element: uncommitted.element,
      lineNumber: 1,
      model: uncommittedModel
    })
    expect(uncommittedEn.details).not.toBeNull()
    expect(uncommittedEn.details!.contents[0]!.value).toContain('**You**')
    expect(uncommittedEn.details!.contents[1]!.value).toBe('Uncommitted changes')
    expect(uncommittedEn.details!.contents[2]!.value).toContain('Open Changes')
    expect(uncommittedEn.details!.contents[2]!.value).not.toContain(
      'Open Changes with Previous Revision'
    )

    await setRendererUiLanguage('zh')
    const zh = await collectHoversAtInline({ element, lineNumber: 1, model })
    expect(zh.details).not.toBeNull()
    expect(zh.details!.contents[0]!.value).toContain('**你**')
    const zhFooter = zh.details!.contents[2]!.value
    expect(zhFooter).toContain('打开与上一修订版本的更改比较')
    expect(zhFooter).toContain(
      '打开此更改之前的追溯（需要更新 Lang Host 上的 Orca 才能打开此更改之前的追溯）'
    )

    const uncommittedZh = await collectHoversAtInline({
      element: uncommitted.element,
      lineNumber: 1,
      model: uncommittedModel
    })
    expect(uncommittedZh.details).not.toBeNull()
    expect(uncommittedZh.details!.contents[0]!.value).toContain('**你**')
    expect(uncommittedZh.details!.contents[1]!.value).toBe('未提交的更改')
    expect(uncommittedZh.details!.contents[2]!.value).toContain('打开更改')
    expect(uncommittedZh.details!.contents[2]!.value).not.toContain('打开与上一修订版本的更改比较')
  })
})
