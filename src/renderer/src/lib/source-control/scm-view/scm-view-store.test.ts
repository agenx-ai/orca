import { describe, expect, it } from 'vitest'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import { resolveScmSelection, useScmViewStore } from './scm-view-store'

function repos(...keys: string[]): ScmRepo[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: selection reads only `key`.
  return keys.map((key) => ({ key }) as ScmRepo)
}

function selection() {
  const state = useScmViewStore.getState()
  return resolveScmSelection(state.repos, state.requestedSelection, state.requestedActive)
}

describe('focusRepo', () => {
  it('moves the active repository without changing the selection', () => {
    const store = useScmViewStore.getState()
    store.publishRepos({ key: 'focus-test', persistKey: null }, repos('a', 'b', 'c'))
    store.selectRepo('a', 'single')
    store.selectRepo('b', 'toggle')

    useScmViewStore.getState().focusRepo('c')
    expect(selection()).toEqual({ selectedKeys: ['a', 'b'], activeKey: 'c' })

    // An unlisted key is ignored.
    useScmViewStore.getState().focusRepo('missing')
    expect(selection()).toEqual({ selectedKeys: ['a', 'b'], activeKey: 'c' })
  })

  it('refuses selection, focus and ranges for repositories whose folder root is unconfirmed', () => {
    const store = useScmViewStore.getState()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: selection reads only `key` and `rootVerified`.
    const rows = [
      { key: 'a' },
      { key: 'b', rootVerified: false },
      { key: 'c' },
      { key: 'd' }
    ] as ScmRepo[]
    store.publishRepos({ key: 'unverified-test', persistKey: null }, rows)
    store.selectRepo('a', 'single')

    store.selectRepo('b', 'single')
    expect(selection()).toEqual({ selectedKeys: ['a'], activeKey: 'a' })
    useScmViewStore.getState().focusRepo('b')
    expect(selection()).toEqual({ selectedKeys: ['a'], activeKey: 'a' })
    store.selectRepo('b', 'toggle')
    expect(selection()).toEqual({ selectedKeys: ['a'], activeKey: 'a' })

    store.selectRepo('d', 'range', ['a', 'b', 'c', 'd'])
    expect(selection()).toEqual({ selectedKeys: ['a', 'c', 'd'], activeKey: 'd' })
  })
})
