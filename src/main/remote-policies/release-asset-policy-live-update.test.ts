import { describe, expect, it } from 'vitest'
import { UPSTREAM_CONTENT_REPO } from '../../shared/updater/release-channel'
import {
  releaseAssetPolicyChannelForAppVersion,
  releaseAssetPolicyDownloadUrl,
  type ReleaseAssetPolicySpec
} from './release-asset-policy-live-update'
import {
  agentStateRulesChannelForAppVersion,
  agentStateRulesDownloadUrl
} from '../runtime/agent-state-rules/agent-state-rules-live-update'

type TestPolicy = { revision: number }

function spec(
  overrides: Partial<Extract<ReleaseAssetPolicySpec<TestPolicy>, { releaseTag: unknown }>> = {}
) {
  return {
    name: 'test-policy',
    releaseTag: (channel: 'next' | 'stable') => `test-policy-${channel}`,
    assetName: 'test-policy.json',
    maxBytes: 1024,
    parse: (text: string) => ({ ok: true as const, policy: JSON.parse(text) }),
    ...overrides
  } satisfies ReleaseAssetPolicySpec<TestPolicy>
}

describe('releaseAssetPolicyDownloadUrl', () => {
  it('defaults to the fork repo so fork-authored policies stay on its releases', () => {
    expect(releaseAssetPolicyDownloadUrl(spec(), 'stable')).toBe(
      'https://github.com/agenx-ai/orca/releases/download/test-policy-stable/test-policy.json'
    )
  })

  it('downloads upstream-maintained rules from the upstream repo', () => {
    expect(releaseAssetPolicyDownloadUrl(spec({ repo: UPSTREAM_CONTENT_REPO }), 'next')).toBe(
      'https://github.com/stablyai/orca/releases/download/test-policy-next/test-policy.json'
    )
  })

  it('keeps a fixed release tag shared across channels', () => {
    expect(
      releaseAssetPolicyDownloadUrl(
        spec({ releaseTag: 'fixed-policy', repo: 'agenx-ai/orca' }),
        'next'
      )
    ).toBe('https://github.com/agenx-ai/orca/releases/download/fixed-policy/test-policy.json')
  })
})

describe('release asset channels for fork versions', () => {
  it('maps fork folder releases and plain versions to stable and rc prereleases to next', () => {
    expect(releaseAssetPolicyChannelForAppVersion('1.4.284-folder.1')).toBe('stable')
    expect(releaseAssetPolicyChannelForAppVersion('1.4.284')).toBe('stable')
    expect(releaseAssetPolicyChannelForAppVersion('1.4.284-rc.1')).toBe('next')
    expect(agentStateRulesChannelForAppVersion('1.4.284-folder.1')).toBe('stable')
    expect(agentStateRulesChannelForAppVersion('1.4.284')).toBe('stable')
    expect(agentStateRulesChannelForAppVersion('1.4.284-rc.1')).toBe('next')
  })
})

describe('agentStateRulesDownloadUrl', () => {
  it('reads engine-versioned rules from upstream', () => {
    expect(agentStateRulesDownloadUrl('next')).toBe(
      'https://github.com/stablyai/orca/releases/download/agent-state-rules-engine-1-next/agent-state-rules.json'
    )
    expect(agentStateRulesDownloadUrl('stable')).toBe(
      'https://github.com/stablyai/orca/releases/download/agent-state-rules-engine-1-stable/agent-state-rules.json'
    )
  })
})
