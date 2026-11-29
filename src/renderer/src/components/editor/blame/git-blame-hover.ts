import type * as Monaco from 'monaco-editor'
import type { CancellationToken, editor, IRange, languages } from 'monaco-editor'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { formatGitCommitTime } from '@/lib/source-control/git-commit-hover-format'
import {
  gitGraphUpdateMessage,
  probeGitGraphSupport
} from '@/lib/source-control/graph/git-graph-tab'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { getRuntimeGitCommitLineDiff } from '@/runtime/source-control/git/runtime-git-blame-client'
import {
  addGitBlameHoverEntry,
  gitBlameAvatarSrc,
  isGitBlameHoverData,
  loadGitBlameAvatar,
  loadGitBlameCommit,
  loadGitBlameRemoteUrl,
  type GitBlameHoverData
} from './git-blame-hover-data'
import {
  GIT_BLAME_HOVER_COMMANDS,
  gitBlameDetailsMarkdown,
  gitBlameLineDiffMarkdown
} from './git-blame-hover-markdown'
import { runGitBlameHoverCommand } from './git-blame-hover-actions'
import { isBlameCurrentUser, workingLineSubject } from './git-inline-blame-format'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'

// monaco.editor.MouseTargetType.CONTENT_TEXT / CONTENT_EMPTY
const CONTENT_TEXT = 6
const CONTENT_EMPTY = 7
// ContentHoverController.ID, HoverStartMode.Delayed, HoverStartSource.Mouse
const CONTENT_HOVER_ID = 'editor.contrib.contentHover'
const HOVER_DELAYED = 0
const HOVER_FROM_MOUSE = 0

type HoveredAnnotation = {
  editor: editor.ICodeEditor
  model: editor.ITextModel
  lineNumber: number
  data: GitBlameHoverData
}

let hovered: HoveredAnnotation | null = null

/** Monaco reports the injected text under the mouse but leaves it out of the public type. */
function injectedTextData(detail: unknown): unknown {
  if (typeof detail !== 'object' || detail === null || !('injectedText' in detail)) {
    return undefined
  }
  const injected = detail.injectedText
  if (typeof injected !== 'object' || injected === null || !('options' in injected)) {
    return undefined
  }
  const { options } = injected
  return typeof options === 'object' && options !== null && 'attachedData' in options
    ? options.attachedData
    : undefined
}

/**
 * Monaco anchors a hover by range alone, and the annotation shares its range with the end of the
 * line, so crossing the annotation's edge keeps the old hover. Hide it and start over at `range`.
 */
function restartContentHover(ed: editor.ICodeEditor, range: IRange | null): void {
  const controller: unknown = ed.getContribution(CONTENT_HOVER_ID)
  if (typeof controller !== 'object' || controller === null) {
    return
  }
  if ('hideContentHover' in controller && typeof controller.hideContentHover === 'function') {
    controller.hideContentHover()
  }
  if (
    range &&
    'showContentHover' in controller &&
    typeof controller.showContentHover === 'function'
  ) {
    controller.showContentHover(range, HOVER_DELAYED, HOVER_FROM_MOUSE, false)
  }
}

// Decorations are rebuilt on every blame update, so compare what the annotation shows.
function sameAnnotation(a: HoveredAnnotation, b: HoveredAnnotation): boolean {
  const oid = (line: GitBlameHoverData['line']): string | null =>
    line.kind === 'commit' ? line.commit.oid : null
  return (
    a.model === b.model &&
    a.lineNumber === b.lineNumber &&
    a.data.fileId === b.data.fileId &&
    a.data.workingLine === b.data.workingLine &&
    oid(a.data.line) === oid(b.data.line)
  )
}

/** Arms the hover providers while the mouse is over an inline blame annotation in `ed`. */
function trackAnnotationHover(ed: editor.ICodeEditor): void {
  const clear = (): void => {
    if (hovered?.editor === ed) {
      hovered = null
    }
  }
  ed.onMouseMove(({ target }) => {
    const data = target.type === CONTENT_TEXT ? injectedTextData(target.detail) : undefined
    const model = ed.getModel()
    const previous = hovered?.editor === ed ? hovered : null
    const lineNumber = target.position?.lineNumber
    if (isGitBlameHoverData(data) && model && lineNumber !== undefined) {
      const next = { editor: ed, model, lineNumber, data }
      hovered = next
      if (!previous || !sameAnnotation(previous, next)) {
        restartContentHover(ed, target.range)
      }
      return
    }
    clear()
    // Off the annotation but still on its line: the old range would keep the blame hover up.
    if (
      previous &&
      previous.lineNumber === lineNumber &&
      (target.type === CONTENT_TEXT || target.type === CONTENT_EMPTY)
    ) {
      restartContentHover(ed, target.type === CONTENT_TEXT ? target.range : null)
    }
  })
  // Models are shared across split panes, so a keyboard hover in another pane must not match.
  ed.onKeyDown(() => {
    if (hovered && hovered.editor !== ed) {
      hovered = null
    }
  })
  ed.onMouseLeave(clear)
  ed.onDidChangeModel(clear)
  ed.onDidDispose(clear)
}

function hoveredAt(model: editor.ITextModel, position: Monaco.IPosition): HoveredAnnotation | null {
  return hovered?.model === model &&
    hovered.editor.getModel() === model &&
    hovered.lineNumber === position.lineNumber
    ? hovered
    : null
}

/** Commit links open Git Graph only on hosts that have it; an older host says to update. */
async function gitGraphLinks(
  git: RuntimeGitContext
): Promise<{ linked: boolean; notice?: string }> {
  const { worktreeId } = git
  if (!worktreeId) {
    return { linked: false }
  }
  const { executionHostId } = listingHost(git)
  const support = await probeGitGraphSupport(worktreeId, executionHostId).catch(() => null)
  return support === false
    ? { linked: false, notice: gitGraphUpdateMessage(worktreeId, translate, executionHostId) }
    : { linked: support === true }
}

async function avatarFor(name: string | undefined, email: string | undefined): Promise<string> {
  return (await loadGitBlameAvatar(email)) ?? gitBlameAvatarSrc(name, email)
}

async function detailsHover(
  { data, lineNumber }: HoveredAnnotation,
  token: CancellationToken
): Promise<languages.Hover | null> {
  const { line, target, currentUser } = data
  const { git } = target
  const locale = getIntlLocale()
  const you = translate('editor.gitBlame.you', 'You')
  if (line.kind === 'uncommitted') {
    const avatarSrc = await avatarFor(currentUser?.name, currentUser?.email)
    if (token.isCancellationRequested) {
      return null
    }
    const now = Date.now()
    return {
      contents: gitBlameDetailsMarkdown({
        entry: addGitBlameHoverEntry({ data, lineNumber }),
        author: you,
        avatarSrc,
        time: formatGitCommitTime({
          timestamp: data.worktreeMtime ?? now,
          now,
          locale,
          t: translate
        }),
        message: workingLineSubject(data.workingLine),
        oid: null,
        actions: { showCommit: false, openChanges: !!git.worktreeId, openRemote: false }
      })
    }
  }
  const { commit } = line
  const [item, remoteUrl, avatarSrc, graph] = await Promise.all([
    loadGitBlameCommit(git, commit.oid),
    loadGitBlameRemoteUrl(git, commit.oid),
    avatarFor(commit.author, commit.authorEmail),
    gitGraphLinks(git)
  ])
  if (token.isCancellationRequested) {
    return null
  }
  const now = Date.now()
  return {
    contents: gitBlameDetailsMarkdown({
      entry: addGitBlameHoverEntry({ data, lineNumber }),
      author: isBlameCurrentUser(commit, currentUser) ? you : commit.author,
      avatarSrc,
      time: formatGitCommitTime({
        timestamp: commit.authorTime,
        committerTimestamp: item?.committerTimestamp,
        now,
        locale,
        t: translate
      }),
      message: item?.message || commit.summary,
      oid: commit.oid,
      actions: { showCommit: graph.linked, openChanges: !!git.worktreeId, openRemote: !!remoteUrl },
      notice: graph.notice
    })
  }
}

async function lineDiffHover(
  { data, lineNumber }: HoveredAnnotation,
  token: CancellationToken
): Promise<languages.Hover | null> {
  const { line, target } = data
  if (line.kind !== 'commit' || !line.origin) {
    return null
  }
  const { commit, origin } = line
  const [diff, graph] = await Promise.all([
    getRuntimeGitCommitLineDiff(target.git, {
      oid: commit.oid,
      path: origin.originalPath,
      originalLine: origin.originalLine
    }),
    gitGraphLinks(target.git)
  ])
  if (!diff || token.isCancellationRequested) {
    return null
  }
  const entry = addGitBlameHoverEntry({
    data,
    lineNumber,
    previousOid: diff.previousOid ?? undefined
  })
  return {
    contents: [
      gitBlameLineDiffMarkdown({
        entry,
        oid: commit.oid,
        previousOid: diff.previousOid,
        oldLine: diff.oldLine,
        newLine: diff.newLine,
        canShowCommit: graph.linked,
        canOpenChanges: !!target.git.worktreeId
      })
    ]
  }
}

let installed: typeof Monaco | null = null

/**
 * Two providers, like GitLens: commit details, then the line's change. The editor merges them
 * with language hovers and shows its own loading row until they answer.
 */
export function installGitBlameHover(monaco: typeof Monaco): void {
  if (installed === monaco) {
    return
  }
  installed = monaco
  // Listeners end with their editor; only blame annotations carry hover data.
  monaco.editor.onDidCreateEditor(trackAnnotationHover)
  // Newer registrations are asked first, so the details provider registers last to lead.
  monaco.languages.registerHoverProvider('*', {
    provideHover: (model, position, token) => {
      const annotation = hoveredAt(model, position)
      return annotation ? lineDiffHover(annotation, token) : null
    }
  })
  monaco.languages.registerHoverProvider('*', {
    provideHover: (model, position, token) => {
      const annotation = hoveredAt(model, position)
      return annotation ? detailsHover(annotation, token) : null
    }
  })
  for (const command of Object.values(GIT_BLAME_HOVER_COMMANDS)) {
    monaco.editor.registerCommand(command, (_accessor, value: unknown) =>
      runGitBlameHoverCommand(command, value)
    )
  }
}
