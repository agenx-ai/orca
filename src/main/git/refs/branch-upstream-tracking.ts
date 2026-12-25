import type { RuntimeGitBranchUpstream } from '../../../shared/worktree/catalog/runtime-worktree-contracts'

// lstrip=2 keeps the same name branch labels use; `:short` disambiguates same-named tags.
// remotename/remoteref (Git 2.16) name the configured remote and its branch, which `:short` cannot split.
export const BRANCH_UPSTREAM_TRACKING_ARGS = [
  'for-each-ref',
  '--format=%(refname:lstrip=2)%00%(upstream:short)%00%(upstream:track)%00%(upstream:remotename)%00%(upstream:remoteref)',
  'refs/heads'
]

/** `upstream:track` prints `[ahead N, behind M]` or `[gone]` after equal counts. */
export function parseBranchUpstreamTracking(
  stdout: string
): Record<string, RuntimeGitBranchUpstream> {
  const upstreams: Record<string, RuntimeGitBranchUpstream> = Object.create(null)
  for (const line of stdout.split('\n')) {
    if (!line) {
      continue
    }
    const [name, upstream, track = '', remote = '', remoteRef = ''] = line
      .replace(/\r$/, '')
      .split('\0')
    if (!name || !upstream) {
      continue
    }
    const configured = remote && remoteRef ? { remote, remoteRef } : {}
    if (track === '[gone]') {
      upstreams[name] = { name: upstream, ahead: 0, behind: 0, gone: true, ...configured }
      continue
    }
    upstreams[name] = {
      name: upstream,
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
      behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
      ...configured
    }
  }
  return upstreams
}
