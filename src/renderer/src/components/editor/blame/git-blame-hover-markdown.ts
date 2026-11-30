import type { IMarkdownString } from 'monaco-editor'
import { translate } from '@/i18n/i18n'
import { formatGitCommitMessage } from '@/lib/source-control/git-commit-hover-format'

export const GIT_BLAME_HOVER_COMMANDS = {
  showCommit: 'orca.gitBlame.showCommit',
  copySha: 'orca.gitBlame.copySha',
  openChanges: 'orca.gitBlame.openChanges',
  openBlamePrior: 'orca.gitBlame.openBlamePriorToChange',
  openRemote: 'orca.gitBlame.openRemote'
} as const

export type GitBlameHoverCommand =
  (typeof GIT_BLAME_HOVER_COMMANDS)[keyof typeof GIT_BLAME_HOVER_COMMANDS]

const ENABLED_COMMANDS: string[] = Object.values(GIT_BLAME_HOVER_COMMANDS)

/** Links name a live hover entry, never a repo or path, so a forged link reaches nothing else. */
export type GitBlameHoverCommandArgs = { entry: string; revision?: 'previous' }

export function gitBlameCommandUri(
  command: GitBlameHoverCommand,
  args: GitBlameHoverCommandArgs
): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify([args]))}`
}

export function parseGitBlameCommandArgs(value: unknown): GitBlameHoverCommandArgs | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const { entry, revision } = value as Record<string, unknown>
  if (typeof entry !== 'string' || !/^[0-9a-z]{1,16}$/.test(entry)) {
    return null
  }
  if (revision === undefined) {
    return { entry }
  }
  return revision === 'previous' ? { entry, revision } : null
}

export function escapeMarkdownText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()#+\-.!<>|~&$:"']/g, '\\$&')
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

const codicon = (name: string): string => `<span class="codicon codicon-${name}"></span>`

const escapeHtmlAttribute = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

function commandLink(
  label: string,
  command: GitBlameHoverCommand,
  args: GitBlameHoverCommandArgs,
  title: string
): string {
  return `[${label}](${gitBlameCommandUri(command, args)} "${title.replace(/["\\]/g, '\\$&')}")`
}

function shaLink(oid: string, args: GitBlameHoverCommandArgs): string {
  return commandLink(
    `${codicon('git-commit')}&nbsp;${oid.slice(0, 7)}`,
    GIT_BLAME_HOVER_COMMANDS.showCommit,
    args,
    translate('editor.gitBlame.hover.showCommit', 'Show Commit')
  )
}

// Trusted for the span colors and codicons only; any command outside this hover stays disabled.
const trusted = { isTrusted: { enabledCommands: ENABLED_COMMANDS } }

/** Every newline is a hard break, as GitLens renders messages; fenced code keeps its lines. */
export function gitBlameMessageMarkdown(message: string): string {
  let fence: string | null = null
  return formatGitCommitMessage(message)
    .split('\n')
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (marker && (fence === null || (marker[0] === fence[0] && marker.length >= fence.length))) {
        fence = fence === null ? marker : null
        return line
      }
      return fence === null && line.trim() ? `${line}  ` : line
    })
    .join('\n')
    .replace(/ +$/, '')
}

export type GitBlameDetailsHover = {
  entry: string
  author: string
  avatarSrc: string | null
  time: { relative: string; absolute: string }
  message: string
  /** Null for an uncommitted line. */
  oid: string | null
  actions: {
    showCommit: boolean
    openChanges: boolean
    openRemote: boolean
    /** Absent hides it; `disabledReason` shows it dimmed, with the reason as its tooltip. */
    blamePrior?: { disabledReason?: string }
  }
  /** Why the commit links are plain text, such as a host too old for Git Graph. */
  notice?: string
}

// The span is the CSS hook (`main.css`): Monaco keeps only --vscode-* colors on spans.
const avatarImage = (src: string): string =>
  `<span style="color:var(--vscode-orcaGitBlame-avatar);">![](${src}|width=32,height=32)</span> &nbsp;`

export function gitBlameDetailsMarkdown(hover: GitBlameDetailsHover): IMarkdownString[] {
  const { entry, author, avatarSrc, time, message, oid, actions, notice } = hover
  const header = [
    avatarSrc ? avatarImage(avatarSrc) : '',
    `<span style="color:var(--vscode-textLink-foreground);">**${escapeMarkdownText(author)}**</span>`,
    ` &nbsp;${codicon('history')} ${escapeMarkdownText(time.relative)}`,
    ` *(${escapeMarkdownText(time.absolute)})*`
  ].join('')
  const args = { entry }
  const openChanges = actions.openChanges
    ? commandLink(
        codicon('compare-changes'),
        GIT_BLAME_HOVER_COMMANDS.openChanges,
        args,
        oid
          ? translate('editor.gitBlame.hover.openChanges', 'Open Changes with Previous Revision')
          : translate('editor.gitBlame.hover.openWorkingChanges', 'Open Changes')
      )
    : ''
  const blamePriorTitle = translate(
    'editor.gitBlame.hover.openBlamePrior',
    'Open Blame Prior to this Change'
  )
  const blamePrior = !actions.blamePrior
    ? ''
    : actions.blamePrior.disabledReason === undefined
      ? commandLink(
          codicon('versions'),
          GIT_BLAME_HOVER_COMMANDS.openBlamePrior,
          args,
          blamePriorTitle
        )
      : `<span title="${escapeHtmlAttribute(
          translate('editor.gitBlame.hover.unavailableAction', '{{action}} ({{reason}})', {
            action: blamePriorTitle,
            reason: actions.blamePrior.disabledReason
          })
        )}" style="color:var(--vscode-orcaGitBlame-disabled);">${codicon('versions')}</span>`
  const groups = oid
    ? [
        [
          actions.showCommit
            ? commandLink(
                `<span style="background-color:var(--vscode-textCodeBlock-background);border-radius:3px;">&nbsp;${codicon('git-commit')}&nbsp;${oid.slice(0, 7)}&nbsp;</span>`,
                GIT_BLAME_HOVER_COMMANDS.showCommit,
                args,
                translate('editor.gitBlame.hover.showCommit', 'Show Commit')
              )
            : codeSpan(oid.slice(0, 7)),
          commandLink(
            codicon('copy'),
            GIT_BLAME_HOVER_COMMANDS.copySha,
            args,
            translate('editor.gitBlame.hover.copySha', 'Copy SHA')
          ),
          openChanges,
          blamePrior
        ],
        [
          actions.showCommit
            ? commandLink(
                codicon('git-branch'),
                GIT_BLAME_HOVER_COMMANDS.showCommit,
                args,
                translate('editor.gitBlame.hover.openGraph', 'Open in Git Graph')
              )
            : '',
          actions.openRemote
            ? commandLink(
                codicon('globe'),
                GIT_BLAME_HOVER_COMMANDS.openRemote,
                args,
                translate('editor.gitBlame.hover.openRemote', 'Open Commit on Remote')
              )
            : ''
        ]
      ]
    : [[openChanges]]
  const row = groups
    .map((group) => group.filter(Boolean).join(' &nbsp;'))
    .filter(Boolean)
    .join(' &nbsp;&nbsp;|&nbsp;&nbsp; ')
  const footer = [row, notice ? `*${escapeMarkdownText(notice)}*` : ''].filter(Boolean).join('\n\n')
  return [
    { value: header, ...trusted },
    // The message is untrusted: no HTML, theme icons, or command links.
    { value: gitBlameMessageMarkdown(message) },
    ...(footer ? [{ value: `---\n\n${footer}`, ...trusted }] : [])
  ]
}

export type GitBlameLineDiffHover = {
  entry: string
  oid: string
  previousOid: string | null
  oldLine: string | null
  newLine: string
  canShowCommit: boolean
  canOpenChanges: boolean
}

export function gitBlameLineDiffMarkdown(hover: GitBlameLineDiffHover): IMarkdownString {
  const { entry, oid, previousOid, oldLine, newLine, canShowCommit, canOpenChanges } = hover
  const line = (sign: '-' | '+', text: string, color: string): string =>
    `<span style="color:var(--vscode-orcaGitBlame-${color});">${codeSpan(`${sign}${text.trim()}`)}</span>`
  const diff = [
    ...(oldLine === null ? [] : [`${line('-', oldLine, 'deleted')}  `]),
    line('+', newLine, 'added')
  ].join('\n')
  const sha = (value: string, args: GitBlameHoverCommandArgs): string =>
    canShowCommit ? shaLink(value, args) : codeSpan(value.slice(0, 7))
  const changes =
    oldLine === null || previousOid === null
      ? translate('editor.gitBlame.hover.changesAdded', 'Changes added in {{sha}}', {
          sha: sha(oid, { entry })
        })
      : translate('editor.gitBlame.hover.changesBetween', 'Changes {{previous}} ⟷ {{sha}}', {
          previous: sha(previousOid, { entry, revision: 'previous' }),
          sha: sha(oid, { entry })
        })
  const footer = canOpenChanges
    ? `${changes} &nbsp;&nbsp;|&nbsp;&nbsp; ${commandLink(
        codicon('compare-changes'),
        GIT_BLAME_HOVER_COMMANDS.openChanges,
        { entry },
        translate('editor.gitBlame.hover.openChanges', 'Open Changes with Previous Revision')
      )}`
    : changes
  return { value: `${diff}\n\n---\n\n${footer}`, ...trusted }
}
