import {
  GIT_HISTORY_REFS_CAPABILITY,
  GIT_GRAPH_TAB_CAPABILITY,
  GIT_COMMIT_ACTIONS_CAPABILITY,
  GIT_BLAME_CAPABILITY
} from './git-graph-capabilities'
export const GITHUB_COMPLETE_PR_CHECK_OBSERVATION_CAPABILITY =
  'github.complete-pr-check-observation.v1' as const
export const GITHUB_MARK_PR_READY_RUNTIME_CAPABILITY = 'github.markPRReadyForReview' as const
export const GITHUB_EXACT_WORK_ITEM_TARGET_RUNTIME_CAPABILITY =
  'github.exact-work-item-target.v1' as const
export const HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY = 'hostedReview.exact-base.v1' as const
export const HOSTED_REVIEW_EXACT_BASE_UPDATE_REQUIRED_MESSAGE =
  'This branch name requires a newer Orca server. Update the server and try again.'
// Hosts with this capability let mobile call github.markPRReadyForReview.
export const MOBILE_GITHUB_MARK_PR_READY_RUNTIME_CAPABILITY =
  'mobile.github.markPRReadyForReview.v1' as const
// Hosts with this capability let mobile call github.markPRDraft; older hosts hide Mark as draft.
export const MOBILE_GITHUB_MARK_PR_DRAFT_RUNTIME_CAPABILITY =
  'mobile.github.markPRDraft.v1' as const
export const GITHUB_MARK_PR_READY_UPDATE_REQUIRED_MESSAGE =
  'Marking a pull request ready requires a newer Orca server. Update the server and try again.'
export const GITLAB_READY_FOR_REVIEW_RUNTIME_CAPABILITY =
  'gitlab.updateMR.readyForReview.v1' as const
export const GITLAB_READY_FOR_REVIEW_UPDATE_REQUIRED_MESSAGE =
  'Marking a merge request ready requires a newer Orca server. Update the server and try again.'
// Older servers drop `involvement` from gitlab.listMRs and would list everyone's MRs.
export const GITLAB_MR_INVOLVEMENT_RUNTIME_CAPABILITY = 'gitlab.listMRs.involvement.v1' as const
export const GITLAB_MR_INVOLVEMENT_UPDATE_REQUIRED_MESSAGE =
  'Filtering merge requests by you requires a newer Orca server. Update the server and try again.'
// Older servers drop `query` from gitlab.listIssues and would list issues the search does not match.
export const GITLAB_ISSUE_SEARCH_RUNTIME_CAPABILITY = 'gitlab.listIssues.query.v1' as const
export const GITLAB_ISSUE_SEARCH_UPDATE_REQUIRED_MESSAGE =
  'Searching issues requires a newer Orca server. Update the server and try again.'
// Commit-message generation: the host plans Antigravity with the model the user configured.
// Kept for pre-#50123 clients; v1.4.286 also advertised it while retiring agy -p, so do not gate on it.
export const ANTIGRAVITY_CONFIGURED_MODEL_RUNTIME_CAPABILITY =
  'git.antigravity-configured-model.v1' as const
// Hosts with this capability execute Antigravity headless text generation rather than falling back.
export const ANTIGRAVITY_HEADLESS_GENERATION_RUNTIME_CAPABILITY =
  'git.antigravity-headless-generation.v1' as const
export const ANTIGRAVITY_HEADLESS_GENERATION_UPDATE_REQUIRED_MESSAGE =
  'This remote Orca server does not support Antigravity text generation. Update the remote server or choose another Source Control AI agent.'
// Older servers lack bitbucket.connect; clients refuse rather than save the credential on the wrong machine.
export const BITBUCKET_CREDENTIALS_RUNTIME_CAPABILITY = 'bitbucket.credentials.v1' as const
// Multi-repository folder projects: scan panel and nested branch operations.
export const FOLDER_REPOS_RUNTIME_CAPABILITY = 'folder.repos.v1' as const
// The scan can return the folder itself and Git RPCs accept its nested `.` selector.
export const FOLDER_ROOT_REPO_RUNTIME_CAPABILITY = 'folder.repos.root.v1' as const
// Repository exclusion writes git.ignoredRepositories into the folder's .vscode/settings.json.
export const FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY = 'folder.repos.exclude.v1' as const
export const FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY = 'git.folder-compare.v1' as const
// Submodule actions run as pollable server tasks, so recursive updates outlive one RPC deadline.
export const GIT_SUBMODULE_TASK_RUNTIME_CAPABILITY = 'git.submodule-task.v1' as const
// Stash list/apply/pop/drop; older hosts have no stash RPCs.
export const GIT_STASH_RUNTIME_CAPABILITY = 'git.stash.v1' as const
// Tag list/create/delete; older hosts have no tag RPCs.
export const GIT_TAGS_RUNTIME_CAPABILITY = 'git.tags.v1' as const
// Remote list/add/remove/fetch; older hosts have no remote management RPCs.
export const GIT_REMOTES_RUNTIME_CAPABILITY = 'git.remotes.v1' as const
// git.commit honors `amend`; older hosts strip the key and create a new commit instead.
export const GIT_COMMIT_AMEND_RUNTIME_CAPABILITY = 'git.commit.amend.v1' as const
// git.taskFolderCommitMember honors `amend`; older hosts strip the key and create a new commit instead.
export const GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY =
  'git.taskFolderCommitMember.amend.v1' as const
// git.undoCommit/reset/merge/rebase/branchDelete/branchRename/pushRef/remotePrune exist and
// git.tagCreate honors `target`; older hosts lack the methods and strip `target` (tagging HEAD).
export const GIT_REF_ACTIONS_RUNTIME_CAPABILITY = 'git.ref-actions.v1' as const
export const GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE =
  'This Git action requires a newer Orca server. Update the server and try again.'
// git.remoteRefDelete/stashDropMany exist and git.stashCreate honors `staged`; older hosts lack the
// methods and strip `staged` (stashing every change).
export const GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY = 'git.ref-actions.v2' as const
// git.worktreeList lists every worktree of a repo (nested repos too); older hosts lack the method.
export const GIT_WORKTREE_LIST_RUNTIME_CAPABILITY = 'git.worktreeList.v1' as const
// git.contributors counts commits per author; older hosts lack the method.
export const GIT_CONTRIBUTORS_RUNTIME_CAPABILITY = 'git.contributors.v1' as const
// git.history honors `path`/`follow`/`author`; older hosts strip them and return unfiltered history.
export const GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY = 'git.history.filters.v1' as const
// git.history honors `authorExact` (whole-ident author match); older hosts strip it and match a substring.
export const GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY = 'git.history.authorExact.v1' as const
// git.history returns `mergeBases` (every `merge-base --all` result); older hosts send only `mergeBase`.
export const GIT_HISTORY_MERGE_BASES_RUNTIME_CAPABILITY = 'git.history.mergeBases.v1' as const
// git.history `refs` accepts full commit OIDs; older hosts reject them.
export const GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY = 'git.history.commitRefs.v1' as const
// git.history honors a fixed base..tip range when branchOnly is combined with explicit OIDs.
export const GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY = 'git.history.refRange.v1' as const
// git.history honors `ancestryPath` (`baseRef..tip --ancestry-path`); older hosts strip it.
export const GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY = 'git.history.ancestryPath.v1' as const
// git.contributors flags the repository's configured user with `current`; older hosts omit it.
export const GIT_CONTRIBUTORS_CURRENT_USER_RUNTIME_CAPABILITY =
  'git.contributors.currentUser.v1' as const
// files.read/files.watch accept a nested folder repo selector; older hosts reject it, so clients
// fall back to reading or watching through the folder root selector.
export const FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY = 'files.nestedSelector.v1' as const
// repo.searchRefs honors `worktree` for remote refs; older hosts strip it and search the catalog repo.
export const REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY = 'repo.searchRefs.worktree.v1' as const
// git.branchFastForward fetches a remote branch and may fast-forward a non-current local branch.
export const GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY = 'git.branchFastForward.v1' as const
// git.pushToCommit pushes one commit to a remote branch.
export const GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY = 'git.pushToCommit.v1' as const
// git.refWorkingTreeChanges/refWorkingTreeDiff compare a ref with the working tree.
export const GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY =
  'git.refWorkingTreeCompare.v1' as const
export const GIT_VIEW_UPDATE_REQUIRED_MESSAGE =
  'This Git view requires a newer Orca server. Update the server and try again.'
export const GIT_COMMIT_AMEND_UPDATE_REQUIRED_MESSAGE =
  'Amending a commit requires a newer Orca server. Update the server and try again.'

export const GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY = 'git.commitLineDiff.v1' as const
// git.blame honors `revision`; older hosts strip it and blame HEAD instead.
export const GIT_BLAME_REVISION_RUNTIME_CAPABILITY = 'git.blame.revision.v1' as const
// git.stageContent writes given text as a path's index entry (partial staging); older hosts lack it.
export const GIT_STAGE_CONTENT_RUNTIME_CAPABILITY = 'git.stageContent.v1' as const
// git.stageContent refuses such paths: the diff shows filtered or textconv text, not the index blob.
export const GIT_STAGE_CONTENT_FILTERED_MESSAGE =
  'This file has a Git filter or textconv, so selected ranges cannot be staged.'
// files.stat honors `allowOutsideWorkspace` for absolute and `~` paths outside the workspace root.
export const FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY =
  'files.stat.outsideWorkspace.v1' as const
// files.searchPaths serves from a worktree-scoped watcher-invalidated cache and may return partial results.
export const FILES_SEARCH_PATHS_CACHED_RUNTIME_CAPABILITY = 'files.searchPaths.cached.v1' as const
// git.status preserves porcelain v2 index blob OIDs (`indexOid`) on staged entries; older hosts omit them.
export const GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY = 'git.status.indexOid.v1' as const
// Git RPCs accept `linked-worktree:<parent>:<path>` selectors for worktrees outside a folder root.
export const GIT_LINKED_WORKTREE_SELECTOR_RUNTIME_CAPABILITY =
  'git.linkedWorktreeSelector.v1' as const

export const SOURCE_CONTROL_RUNTIME_CAPABILITIES = [
  FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY,
  FILES_SEARCH_PATHS_CACHED_RUNTIME_CAPABILITY,
  GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY,
  GIT_LINKED_WORKTREE_SELECTOR_RUNTIME_CAPABILITY,
  GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY,
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
  GIT_STAGE_CONTENT_RUNTIME_CAPABILITY,
  GIT_HISTORY_REFS_CAPABILITY,
  GIT_GRAPH_TAB_CAPABILITY,
  GIT_COMMIT_ACTIONS_CAPABILITY,
  GIT_BLAME_CAPABILITY,
  GITHUB_COMPLETE_PR_CHECK_OBSERVATION_CAPABILITY,
  GITHUB_EXACT_WORK_ITEM_TARGET_RUNTIME_CAPABILITY,
  HOSTED_REVIEW_EXACT_BASE_RUNTIME_CAPABILITY,
  ANTIGRAVITY_CONFIGURED_MODEL_RUNTIME_CAPABILITY,
  ANTIGRAVITY_HEADLESS_GENERATION_RUNTIME_CAPABILITY,
  GITHUB_MARK_PR_READY_RUNTIME_CAPABILITY,
  MOBILE_GITHUB_MARK_PR_READY_RUNTIME_CAPABILITY,
  MOBILE_GITHUB_MARK_PR_DRAFT_RUNTIME_CAPABILITY,
  GITLAB_READY_FOR_REVIEW_RUNTIME_CAPABILITY,
  GITLAB_MR_INVOLVEMENT_RUNTIME_CAPABILITY,
  GITLAB_ISSUE_SEARCH_RUNTIME_CAPABILITY,
  BITBUCKET_CREDENTIALS_RUNTIME_CAPABILITY,
  FOLDER_REPOS_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY,
  FOLDER_REPO_EXCLUDE_RUNTIME_CAPABILITY,
  FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
  GIT_SUBMODULE_TASK_RUNTIME_CAPABILITY,
  GIT_STASH_RUNTIME_CAPABILITY,
  GIT_TAGS_RUNTIME_CAPABILITY,
  GIT_REMOTES_RUNTIME_CAPABILITY,
  GIT_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_TASK_FOLDER_COMMIT_AMEND_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY,
  GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_HISTORY_AUTHOR_EXACT_RUNTIME_CAPABILITY,
  GIT_HISTORY_MERGE_BASES_RUNTIME_CAPABILITY,
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
  GIT_HISTORY_ANCESTRY_PATH_RUNTIME_CAPABILITY,
  GIT_CONTRIBUTORS_CURRENT_USER_RUNTIME_CAPABILITY,
  FILES_NESTED_SELECTOR_RUNTIME_CAPABILITY,
  REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY,
  GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY,
  GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY,
  GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY
] as const
