import { describe, expect, it } from 'vitest'
import { buildSourceControlManualReviewUrl } from './manual-review-url'

const branch = {
  branchName: 'local-branch',
  repoRemoteName: 'origin',
  repoRemoteUrl: 'git@github.com:example/project.git',
  upstreamName: 'origin/topic/subtopic'
}

describe('manual review links', () => {
  it('lets GitHub choose the default base and points at the upstream branch, not the local name', () => {
    expect(
      buildSourceControlManualReviewUrl({ ...branch, baseRef: null, useDefaultBase: true })
    ).toBe('https://github.com/example/project/compare/topic/subtopic?expand=1')
  })

  it('preserves an explicit base, and requires it for other callers that have not opted in', () => {
    expect(buildSourceControlManualReviewUrl({ ...branch, baseRef: 'refs/heads/main' })).toBe(
      'https://github.com/example/project/compare/main...topic/subtopic?expand=1'
    )
    expect(buildSourceControlManualReviewUrl({ ...branch, baseRef: null })).toBeNull()
  })

  it('lets GitLab choose the default target and rejects unrecognized servers', () => {
    expect(
      buildSourceControlManualReviewUrl({
        ...branch,
        repoRemoteUrl: 'git@gitlab.com:example/project.git',
        baseRef: null,
        useDefaultBase: true
      })
    ).toBe(
      'https://gitlab.com/example/project/-/merge_requests/new?merge_request%5Bsource_branch%5D=topic%2Fsubtopic'
    )
    expect(
      buildSourceControlManualReviewUrl({
        ...branch,
        repoRemoteUrl: 'https://example.test/project/repo.git',
        baseRef: null,
        useDefaultBase: true
      })
    ).toBeNull()
  })
})
