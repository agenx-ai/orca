import { invalidateOwnerRepoRefs } from '../../folder/folder-repo-refs-invalidation'
import type { ScmRepo } from './scm-repo-types'
import { scmRepoIdentity, type ScmStatusSchedulerDeps } from './scm-status-types'

type ScmRefsQueueHost = {
  repo: (key: string) => ScmRepo | undefined
  /** Scanned, polling and reachable. */
  eligible: (repo: ScmRepo) => boolean
  revision: (worktreeId: string) => number
  identity: (key: string) => string | undefined
  signal: () => AbortSignal
  sampleRefs: ScmStatusSchedulerDeps['sampleRefs']
  ownerRefsMoved: (worktreeId: string) => void
}

/**
 * Refs samples, one at a time: every eligible repo on the refs cadence, plus repos just listed or
 * just invalidated (a fresh baseline). Nested repos publish their own move; a project-group member
 * that moved gets its status reread.
 */
export class ScmRefsQueue {
  private readonly keys = new Set<string>()
  private readonly seenRevisions = new Map<string, number>()
  private readonly host: ScmRefsQueueHost

  constructor(host: ScmRefsQueueHost) {
    this.host = host
  }

  add(key: string): void {
    this.keys.add(key)
  }

  clear(): void {
    this.keys.clear()
    this.seenRevisions.clear()
  }

  /** First-seen revision, so a repo added by a rescan keeps its first invalidation. */
  register(repo: ScmRepo): void {
    if (!this.seenRevisions.has(repo.worktreeId)) {
      this.seenRevisions.set(repo.worktreeId, this.host.revision(repo.worktreeId))
    }
  }

  /** Whether refs were invalidated since last seen; queues a fresh baseline sample if so. */
  revisionChanged(repo: ScmRepo): boolean {
    const revision = this.host.revision(repo.worktreeId)
    const previous = this.seenRevisions.get(repo.worktreeId)
    this.seenRevisions.set(repo.worktreeId, revision)
    const changed = previous !== undefined && previous !== revision
    if (changed && this.host.eligible(repo)) {
      this.keys.add(repo.key)
    }
    return changed
  }

  /** `all` are queued first (a full pass); false when `current()` turned false mid-way. */
  async run(all: Iterable<ScmRepo>, current: () => boolean): Promise<boolean> {
    for (const repo of all) {
      if (this.host.eligible(repo)) {
        this.keys.add(repo.key)
      }
    }
    for (const key of this.keys) {
      if (!current()) {
        return false
      }
      this.keys.delete(key)
      const repo = this.host.repo(key)
      if (!repo || !this.host.eligible(repo)) {
        continue
      }
      const identity = scmRepoIdentity(repo)
      const signal = this.host.signal()
      const shouldApply = (): boolean =>
        current() && !signal.aborted && this.host.identity(key) === identity
      const moved = await this.host.sampleRefs(repo, { signal, shouldApply }).catch(() => false)
      if (!current()) {
        this.keys.add(key)
        return false
      }
      if (moved && repo.origin === 'owner') {
        // Members publish no nested refs invalidation; their views follow this one.
        invalidateOwnerRepoRefs(repo.key)
        this.host.ownerRefsMoved(repo.worktreeId)
      }
    }
    return true
  }
}
