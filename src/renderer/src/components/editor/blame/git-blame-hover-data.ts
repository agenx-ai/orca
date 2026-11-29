import { initialsFor } from '@/components/github/github-user-avatar'
import { useAppStore } from '@/store/index'
import { getRuntimeGitHistory } from '@/runtime/source-control/git/runtime-git-status-client'
import { getRuntimeGitRemoteCommitUrl } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { GitHistoryItem } from '../../../../../shared/git/history/git-history-types'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import type { GitBlameTarget } from './git-blame-target'
import type { LineBlame } from './git-blame-line-store'
import type { InlineWorkingLine } from './git-inline-blame-format'

/** What a hover over one inline annotation shows; attached to the annotation's injected text. */
export type GitBlameHoverData = {
  fileId: string
  /** The tab view the annotated editor sits in. */
  viewStateId: string | undefined
  target: GitBlameTarget
  line: LineBlame
  workingLine: InlineWorkingLine
  currentUser: GitUserIdentity | null | undefined
  worktreeMtime: number | undefined
}

const hoverData = new WeakSet<object>()

/** Marks data as this feature's, so only its own annotations arm the hover. */
export function gitBlameHoverData(data: GitBlameHoverData): GitBlameHoverData {
  hoverData.add(data)
  return data
}

export function isGitBlameHoverData(value: unknown): value is GitBlameHoverData {
  return typeof value === 'object' && value !== null && hoverData.has(value)
}

export type GitBlameHoverEntry = {
  data: GitBlameHoverData
  lineNumber: number
  previousOid?: string
}

const MAX_ENTRIES = 32
const entries = new Map<string, GitBlameHoverEntry>()
let entryCount = 0

/** Command links carry only this key; the entry stays valid while its hover can still be open. */
export function addGitBlameHoverEntry(entry: GitBlameHoverEntry): string {
  entryCount += 1
  const key = entryCount.toString(36)
  entries.set(key, entry)
  if (entries.size > MAX_ENTRIES) {
    entries.delete(entries.keys().next().value!)
  }
  return key
}

export function getGitBlameHoverEntry(key: string): GitBlameHoverEntry | undefined {
  return entries.get(key)
}

const MAX_CACHED = 128

function boundedSet<K, V>(cache: Map<K, V>, key: K, value: V): void {
  cache.set(key, value)
  if (cache.size > MAX_CACHED) {
    cache.delete(cache.keys().next().value!)
  }
}

function repoCommitKey(git: RuntimeGitContext, oid: string): string {
  return JSON.stringify([git.target, git.worktreeId, git.worktreePath, git.connectionId, oid])
}

const commits = new Map<string, Promise<GitHistoryItem | null>>()

/** Blame carries only the subject; the full message is read once per commit, on hover. */
export function loadGitBlameCommit(
  git: RuntimeGitContext,
  oid: string
): Promise<GitHistoryItem | null> {
  const key = repoCommitKey(git, oid)
  const hit = commits.get(key)
  if (hit) {
    return hit
  }
  // Failures are not cached, so the next hover asks again.
  const pending = getRuntimeGitHistory(git, { refs: [oid], limit: 1 })
    .then((result) => result.items.find((item) => item.id === oid) ?? null)
    .catch(() => {
      commits.delete(key)
      return null
    })
  boundedSet(commits, key, pending)
  return pending
}

// Remotes can be added or retargeted at any time, so a resolved URL is only reused briefly.
const REMOTE_URL_TTL_MS = 30_000
const remoteUrls = new Map<string, { url: string; at: number }>()

/** The commit's web URL for the hover; a repo without a supported remote is asked again next hover. */
export async function loadGitBlameRemoteUrl(
  git: RuntimeGitContext,
  oid: string
): Promise<string | null> {
  const key = repoCommitKey(git, oid)
  const hit = remoteUrls.get(key)
  if (hit && Date.now() - hit.at < REMOTE_URL_TTL_MS) {
    return hit.url
  }
  remoteUrls.delete(key)
  const url = await getRuntimeGitRemoteCommitUrl(git, { sha: oid }).catch(() => null)
  if (url) {
    boundedSet(remoteUrls, key, { url, at: Date.now() })
  }
  return url
}

const avatars = new Map<string, Promise<string | null>>()

/** The author's cached picture, read only while avatars are on; misses are asked again. */
export function loadGitBlameAvatar(email: string | undefined): Promise<string | null> {
  const ident = email?.trim().toLowerCase()
  const read = window.api.git?.authorAvatarDataUri
  // Views show the GitHub mark for this address; the hover keeps initials instead.
  if (
    !ident ||
    !read ||
    ident === 'noreply@github.com' ||
    useAppStore.getState().settings?.sourceControlShowAvatars !== true
  ) {
    return Promise.resolve(null)
  }
  const hit = avatars.get(ident)
  if (hit) {
    return hit
  }
  const pending = read(ident)
    .catch(() => null)
    .then((uri) => {
      if (!uri) {
        avatars.delete(ident)
      }
      return uri
    })
  boundedSet(avatars, ident, pending)
  return pending
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

/**
 * Initials on the muted tile, as the Views avatar shows them. Monaco hovers only load http(s),
 * file, and data images, so the author picture comes from `loadGitBlameAvatar` as a data URI.
 */
export function gitBlameAvatarSrc(name: string | undefined, email: string | undefined): string {
  const style = getComputedStyle(document.documentElement)
  const color = (token: string): string => escapeXml(style.getPropertyValue(token).trim() || 'gray')
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">',
    `<rect width="32" height="32" rx="3" fill="${color('--muted')}"/>`,
    '<text x="16" y="16" dominant-baseline="central" text-anchor="middle" font-size="14"',
    ` font-weight="600" font-family="sans-serif" fill="${color('--muted-foreground')}">`,
    `${escapeXml(initialsFor(email?.trim().toLowerCase() ?? '', name))}</text></svg>`
  ].join('')
  let binary = ''
  for (const byte of new TextEncoder().encode(svg)) {
    binary += String.fromCharCode(byte)
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`
}
