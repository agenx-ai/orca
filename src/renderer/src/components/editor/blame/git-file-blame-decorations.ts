import type { editor } from 'monaco-editor'
import { getIntlLocale } from '@/i18n/i18n'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import type {
  GitBlameResult,
  GitBlameWorkingTree
} from '../../../../../shared/git/blame/git-blame-types'
import type { LineBlame } from './git-blame-line-store'
import { gitBlameAvatarSrc, type GitBlameHoverData } from './git-blame-hover-data'
import { classifyBlameWorkingLine } from './git-inline-blame-format'
import {
  createBlameHeatmap,
  FILE_BLAME_BLANK,
  formatFileBlameAnnotation
} from './git-file-blame-format'

const FILE_BLAME_CLASS = 'orca-git-blame-file'
const LEAD_CLASS = `${FILE_BLAME_CLASS}-lead`
const UNCOMMITTED_CLASS = `${FILE_BLAME_CLASS}-uncommitted`
// monaco.editor.InjectedTextCursorStops.Right: the cursor stops only after the annotation.
const CURSOR_STOPS_RIGHT = 1
const hoverByOwner = new Map<string, (lineNumber: number) => GitBlameHoverData | undefined>()
let nextOwner = 0

/** The hover data of the whole-file blame annotation `element` draws on `lineNumber`, if it is one. */
export function fileBlameHoverData(
  element: Element | null,
  lineNumber: number | undefined
): GitBlameHoverData | undefined {
  if (!element?.classList.contains(FILE_BLAME_CLASS) || lineNumber === undefined) {
    return undefined
  }
  for (const className of element.classList) {
    const hover = hoverByOwner.get(className)
    if (hover) {
      return hover(lineNumber)
    }
  }
  return undefined
}

export type FileBlameModel = Pick<
  editor.ITextModel,
  'id' | 'getAlternativeVersionId' | 'getLineCount' | 'getDecorationRange'
>

export type FileBlameEditor = Pick<
  editor.IStandaloneCodeEditor,
  'getContainerDomNode' | 'deltaDecorations'
>

export type FileBlameArgs = {
  model: FileBlameModel
  /** The loaded blame; null for a new file staged in the index, whose lines are all uncommitted. */
  blame: Extract<GitBlameResult, { kind: 'ready' }> | null
  currentUser: GitUserIdentity | null | undefined
  worktree: GitBlameWorkingTree
  lineBlameAt: (lineNumber: number) => LineBlame | null
  indexLineAt: (lineNumber: number) => number | undefined
  hover: Pick<GitBlameHoverData, 'fileId' | 'viewStateId' | 'target'> | null
}

type LineAnnotation = { className: string; content: string }

function annotationKey({ className, content }: LineAnnotation): string {
  return `${className}\n${content}`
}

/**
 * Whole-file blame as GitLens's gutter blame shows it, as Monaco injected text before every line
 * so word wrap counts its width: text on the first line of each commit's run, a heatmap bar, and
 * the author's avatar drawn into the leading blank columns. A redraw replaces only the lines whose
 * annotation changed, since every replaced line is laid out again.
 */
export function createFileBlameDecorations(ed: FileBlameEditor): {
  set: (args: FileBlameArgs | null) => void
  dispose: () => void
} {
  nextOwner += 1
  const owner = `${FILE_BLAME_CLASS}-${nextOwner}`
  let ids: string[] = []
  const keyById = new Map<string, string>()
  let style: HTMLStyleElement | null = null
  let rulesText = ''
  let drawnKey = ''
  let drawnBlame: FileBlameArgs['blame'] = null
  let drawnWorktree: GitBlameWorkingTree | null = null
  let latest: FileBlameArgs | null = null
  hoverByOwner.set(owner, (lineNumber) => {
    const line = latest?.lineBlameAt(lineNumber)
    if (!latest?.hover || !line) {
      return undefined
    }
    const { hover, currentUser, worktree, indexLineAt } = latest
    return {
      ...hover,
      line,
      workingLine: classifyBlameWorkingLine(
        line,
        lineNumber,
        worktree.workingTreeState === 'conflict',
        indexLineAt
      ),
      currentUser,
      worktreeMtime: worktree.worktreeMtime
    }
  })
  const writeRules = (next: string): void => {
    if (next === rulesText) {
      return
    }
    rulesText = next
    if (!style) {
      const doc = ed.getContainerDomNode().ownerDocument
      style = doc.head.appendChild(doc.createElement('style'))
    }
    style.textContent = next
  }
  const sync = (model: FileBlameModel, wanted: LineAnnotation[]): void => {
    const covered = new Uint8Array(wanted.length + 1)
    const kept: string[] = []
    const removed: string[] = []
    for (const id of ids) {
      const range = model.getDecorationRange(id)
      const line = range && range.startColumn === 1 ? range.startLineNumber : 0
      const want = line > 0 ? wanted[line - 1] : undefined
      if (want && !covered[line] && keyById.get(id) === annotationKey(want)) {
        covered[line] = 1
        kept.push(id)
      } else {
        removed.push(id)
        keyById.delete(id)
      }
    }
    const added: editor.IModelDeltaDecoration[] = []
    const addedKeys: string[] = []
    wanted.forEach((want, index) => {
      const lineNumber = index + 1
      if (covered[lineNumber]) {
        return
      }
      added.push({
        range: {
          startLineNumber: lineNumber,
          startColumn: 1,
          endLineNumber: lineNumber,
          endColumn: 1
        },
        options: {
          showIfCollapsed: true,
          before: {
            content: want.content,
            inlineClassName: want.className,
            cursorStops: CURSOR_STOPS_RIGHT
          }
        }
      })
      addedKeys.push(annotationKey(want))
    })
    // Editor-owned, so a split pane of the same model without file blame stays plain.
    const addedIds = ed.deltaDecorations(removed, added)
    addedIds.forEach((id, index) => keyById.set(id, addedKeys[index]))
    ids = [...kept, ...addedIds]
  }
  // Avatars are drawn once per blame load; edits only redraw the runs.
  let authors = new Map<string, { className: string; rule: string }>()
  const authorClass = (
    name: string | undefined,
    email: string | undefined,
    used: Set<string>
  ): string => {
    const key = `${name ?? ''}\n${email ?? ''}`
    let author = authors.get(key)
    if (!author) {
      const className = `${owner}-a${authors.size}`
      const src = gitBlameAvatarSrc(name, email)
      author = {
        className,
        rule: `.monaco-editor .${FILE_BLAME_CLASS}.${className} { --orca-git-blame-avatar: url("${src}"); }`
      }
      authors.set(key, author)
    }
    used.add(author.rule)
    return author.className
  }
  const draw = (args: FileBlameArgs): void => {
    const { model, blame, currentUser, worktree, lineBlameAt } = args
    const conflicted = worktree.workingTreeState === 'conflict'
    const now = Date.now()
    const heat = createBlameHeatmap(
      (blame?.commits ?? []).map((commit) => commit.authorTime),
      now
    )
    const runs = new Map<string, { heat: string; lead: string; content: string }>()
    const rules: string[] = []
    const usedAuthors = new Set<string>()
    const runFor = (
      key: string,
      line: LineBlame
    ): { heat: string; lead: string; content: string } => {
      let run = runs.get(key)
      if (run) {
        return run
      }
      const heatClass = `${owner}-h-${key}`
      const author =
        line.kind === 'commit'
          ? authorClass(line.commit.author, line.commit.authorEmail, usedAuthors)
          : currentUser && authorClass(currentUser.name, currentUser.email, usedAuthors)
      const date = line.kind === 'commit' ? line.commit.authorTime : now
      rules.push(
        `.monaco-editor .${FILE_BLAME_CLASS}.${heatClass} { --orca-git-blame-heat: ${heat(date)}; }`
      )
      const uncommitted = line.kind === 'uncommitted' ? ` ${UNCOMMITTED_CLASS}` : ''
      run = {
        heat: `${FILE_BLAME_CLASS} ${owner} ${heatClass}${uncommitted}`,
        lead: `${FILE_BLAME_CLASS} ${owner} ${heatClass}${uncommitted} ${LEAD_CLASS}${author ? ` ${author}` : ''}`,
        content: formatFileBlameAnnotation(
          line,
          currentUser,
          conflicted,
          worktree.worktreeMtime,
          now
        )
      }
      runs.set(key, run)
      return run
    }
    const wanted: LineAnnotation[] = []
    let previousKey: string | null = null
    for (let lineNumber = 1; lineNumber <= model.getLineCount(); lineNumber++) {
      const line = lineBlameAt(lineNumber)
      const key = !line ? null : line.kind === 'commit' ? line.commit.oid.slice(0, 16) : 'u'
      if (!line || !key) {
        wanted.push({ className: `${FILE_BLAME_CLASS} ${owner}`, content: FILE_BLAME_BLANK })
      } else if (key === previousKey) {
        wanted.push({ className: runFor(key, line).heat, content: FILE_BLAME_BLANK })
      } else {
        // GitLens `blame.compact`: only the first line of a run shows its text.
        const run = runFor(key, line)
        wanted.push({ className: run.lead, content: run.content })
      }
      previousKey = key
    }
    writeRules([...usedAuthors, ...rules].join('\n'))
    sync(model, wanted)
  }
  const clear = (): void => {
    ed.deltaDecorations(ids, [])
    ids = []
    keyById.clear()
  }
  return {
    set: (args) => {
      latest = args
      if (!args) {
        drawnKey = ''
        drawnBlame = null
        drawnWorktree = null
        clear()
        return
      }
      // Cursor moves change nothing here; edits, a new load, or the language redraw.
      const key = [
        args.model.id,
        args.model.getAlternativeVersionId(),
        args.currentUser?.email,
        getIntlLocale()
      ].join('\n')
      if (
        key === drawnKey &&
        args.blame === drawnBlame &&
        args.worktree === drawnWorktree &&
        ids.length > 0
      ) {
        return
      }
      if (args.blame !== drawnBlame) {
        authors = new Map()
      }
      drawnKey = key
      drawnBlame = args.blame
      drawnWorktree = args.worktree
      draw(args)
    },
    dispose: () => {
      hoverByOwner.delete(owner)
      clear()
      style?.remove()
    }
  }
}
