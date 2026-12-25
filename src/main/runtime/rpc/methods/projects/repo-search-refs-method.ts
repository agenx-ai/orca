import { REPO_SEARCH_REFS_DEFAULT_LIMIT } from '../../../../../shared/git/refs/repo-search-limits'
import { RepoSearchRefs } from '../../../../../shared/rpc-contract/projects/repo-params'
import { defineMethod, notShared } from '../../core'
import {
  projectRepoSearchRefsForClient,
  repoSearchRefSelectorForm
} from './repo-search-ref-projection'

export const REPO_SEARCH_REFS_METHOD = defineMethod({
  name: 'repo.searchRefs',
  ...notShared('workspace'),
  params: RepoSearchRefs,
  handler: async (params, { runtime, clientCapabilities, signal }) =>
    projectRepoSearchRefsForClient(
      params.namespace === 'remote' && params.worktree
        ? await runtime.searchRuntimeGitRemoteRefs(
            params.worktree,
            params.query,
            params.limit ?? REPO_SEARCH_REFS_DEFAULT_LIMIT,
            repoSearchRefSelectorForm(clientCapabilities),
            signal
          )
        : await runtime.searchRepoRefs(
            params.repo,
            params.query,
            params.limit,
            repoSearchRefSelectorForm(clientCapabilities),
            params.namespace,
            signal
          ),
      clientCapabilities
    )
})
