import type { ResolvedWorktree } from './catalog/runtime-worktree-path-identity'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { resolveFolderNestedGitSelector } from './folder-nested-git-target'
import { RuntimeWorkspaceSelectors } from './workspace-selectors'

export abstract class RuntimeFolderNestedGitSelectors extends RuntimeWorkspaceSelectors {
  /** Only Git RPC paths may synthesize a nested checkout; workspace lifecycle and metadata calls must reject it. */
  protected async resolveFolderNestedGitSelector(selector: string): Promise<ResolvedWorktree> {
    return resolveFolderNestedGitSelector(selector, {
      resolveWorkspaceCandidate: (s, o) => this.resolveWorkspaceCandidate(s, o),
      isFolderProjectRoot: (w) =>
        (this.store?.getRepos() ?? []).some((r) => r.id === w.repoId && isFolderRepo(r))
    })
  }
}
