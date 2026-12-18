import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { resolveScmSelection, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { revealScmPane } from '../panes/scm-pane-reveal'

/** Commit actions a Repositories row hands to that repository's Changes node. */
export type ScmCommitRequestKind = 'commit' | 'commit_push' | 'commit_sync' | 'commit_amend'

const expanders = new Map<string, () => void>()
// Repositories a conflict revealed before their Changes node mounted.
const expandOnMount = new Set<string>()
const runners = new Map<string, (kind: ScmCommitRequestKind) => void>()
// The commit message lives in the node's input, so a request waits until the node shows it;
// one the node never picks up soon must not commit when the user expands it later.
const PENDING_MS = 5000
const pending = new Map<
  string,
  { kind: ScmCommitRequestKind; timer: ReturnType<typeof setTimeout> }
>()

function takePending(repoKey: string): ScmCommitRequestKind | null {
  const request = pending.get(repoKey)
  if (!request) {
    return null
  }
  clearTimeout(request.timer)
  pending.delete(repoKey)
  return request.kind
}

function runPending(repoKey: string): void {
  const run = runners.get(repoKey)
  const waiting = run ? takePending(repoKey) : null
  if (run && waiting) {
    run(waiting)
  }
}

/** A mounted Changes node (selected repo), expanded or not. */
export function registerScmChangesNode(repoKey: string, expand: () => void): () => void {
  expanders.set(repoKey, expand)
  if (expandOnMount.delete(repoKey) || pending.has(repoKey)) {
    expand()
  }
  return () => {
    if (expanders.get(repoKey) === expand) {
      expanders.delete(repoKey)
    }
  }
}

/** An expanded Changes node whose body can commit; takes over a request made before it mounted. */
export function registerScmCommitRunner(
  repoKey: string,
  run: (kind: ScmCommitRequestKind) => void
): () => void {
  runners.set(repoKey, run)
  runPending(repoKey)
  return () => {
    if (runners.get(repoKey) === run) {
      runners.delete(repoKey)
    }
  }
}

/**
 * Commits through the repo's Changes node: shows and expands the Changes pane, adds the repo to
 * Changes and expands its node, then runs once that renders. A request nothing picks up expires
 * with a notice instead of committing later.
 */
export function requestScmCommit(repoKey: string, kind: ScmCommitRequestKind): void {
  const previous = pending.get(repoKey)
  if (previous) {
    clearTimeout(previous.timer)
  }
  const timer = setTimeout(() => {
    if (pending.get(repoKey)?.timer !== timer) {
      return
    }
    pending.delete(repoKey)
    toast.warning(
      translate(
        'sourceControl.changes.commitRequestExpired',
        'Changes did not open this repository in time, so nothing was committed. Try again.'
      )
    )
  }, PENDING_MS)
  pending.set(repoKey, { kind, timer })
  revealScmPane('changes')
  showInChanges(repoKey)
  expanders.get(repoKey)?.()
  // A node that was already expanded registers nothing new; run it once the pane has rendered.
  requestAnimationFrame(() => runPending(repoKey))
}

/** Adds the repo to the Repositories selection Changes shows, keeping the repos already there. */
function showInChanges(repoKey: string): void {
  const store = useScmViewStore.getState()
  const { selectedKeys } = resolveScmSelection(
    store.repos,
    store.requestedSelection,
    store.requestedActive
  )
  if (!selectedKeys.includes(repoKey)) {
    store.selectRepo(repoKey, 'toggle')
  }
}

/**
 * Shows a repository a write left conflicted in Changes: the pane, the repo added to the
 * selection and its node expanded. Only while the workspace the write ran in is still shown.
 */
export function revealScmChangesRepo(repoKey: string, scopeKey: string | null): void {
  const store = useScmViewStore.getState()
  if (store.scopeKey !== scopeKey || !store.repos.some((repo) => repo.key === repoKey)) {
    return
  }
  revealScmPane('changes')
  showInChanges(repoKey)
  const expand = expanders.get(repoKey)
  if (expand) {
    expand()
  } else {
    expandOnMount.add(repoKey)
  }
}

/** Brings the repo's commit input into view and focuses it. */
export function focusScmCommitInput(repoKey: string): void {
  const input = document.querySelector<HTMLTextAreaElement>(
    `[data-scm-changes-repo="${CSS.escape(repoKey)}"] textarea`
  )
  input?.scrollIntoView({ block: 'nearest' })
  input?.focus()
}
