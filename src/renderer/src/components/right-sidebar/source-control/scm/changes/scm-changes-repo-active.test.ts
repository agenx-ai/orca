import { describe, expect, it } from 'vitest'
import { isScmChangesRepoSectionActive } from './scm-changes-repo-active'

describe('isScmChangesRepoSectionActive', () => {
  it('runs a section that is expanded on screen', () => {
    expect(isScmChangesRepoSectionActive(true, true, false)).toBe(true)
  })

  it('idles a collapsed or off-screen section while its Scope menu is closed', () => {
    expect(isScmChangesRepoSectionActive(false, true, false)).toBe(false)
    expect(isScmChangesRepoSectionActive(true, false, false)).toBe(false)
    expect(isScmChangesRepoSectionActive(false, false, false)).toBe(false)
  })

  it('wakes an inactive section while the pane Scope menu targets it', () => {
    // A collapsed node freezes its store snapshot; opening Scope must let it read the current HEAD.
    expect(isScmChangesRepoSectionActive(false, true, true)).toBe(true)
    expect(isScmChangesRepoSectionActive(true, false, true)).toBe(true)
    expect(isScmChangesRepoSectionActive(false, false, true)).toBe(true)
  })
})
