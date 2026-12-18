import { expect, it } from 'vitest'
import { parseBranchUpstreamTracking } from './branch-upstream-tracking'

it('parses ahead, behind, gone, and up-to-date tracking states', () => {
  const stdout = [
    'main\0origin/main\0[ahead 1, behind 2]',
    'feature\0origin/feature\0[gone]',
    'clean\0origin/clean\0',
    'local-only\0\0',
    ''
  ].join('\n')
  expect(parseBranchUpstreamTracking(stdout)).toEqual({
    main: { name: 'origin/main', ahead: 1, behind: 2 },
    feature: { name: 'origin/feature', ahead: 0, behind: 0, gone: true },
    clean: { name: 'origin/clean', ahead: 0, behind: 0 }
  })
})

it('keeps the configured remote and its branch, which the short name cannot split', () => {
  const stdout = [
    'x\0origin/feature/x\0\0origin\0refs/heads/feature/x',
    'local\0main\0\0.\0refs/heads/main',
    ''
  ].join('\n')
  expect(parseBranchUpstreamTracking(stdout)).toEqual({
    x: {
      name: 'origin/feature/x',
      ahead: 0,
      behind: 0,
      remote: 'origin',
      remoteRef: 'refs/heads/feature/x'
    },
    local: { name: 'main', ahead: 0, behind: 0, remote: '.', remoteRef: 'refs/heads/main' }
  })
})

it('treats a trailing carriage return as line punctuation', () => {
  expect(parseBranchUpstreamTracking('main\0origin/main\0[ahead 3]\r\n')).toEqual({
    main: { name: 'origin/main', ahead: 3, behind: 0 }
  })
})
