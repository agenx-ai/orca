import { describe, expect, it } from 'vitest'
import { contributorIdent, sortContributors } from './contributor-rows'

describe('sortContributors', () => {
  it('orders by commit count, most first, keeping the host order on ties', () => {
    const sorted = sortContributors([
      { name: 'Ann', email: 'ann@example.com', commitCount: 2 },
      { name: 'Bob', email: 'bob@example.com', commitCount: 7 },
      { name: 'Cid', email: 'cid@example.com', commitCount: 2 },
      { name: 'Dee', email: 'dee@example.com', commitCount: 11 }
    ])
    expect(sorted.map((contributor) => contributor.name)).toEqual(['Dee', 'Bob', 'Ann', 'Cid'])
  })
})

describe('contributorIdent', () => {
  it('formats the author filter as shortlog groups it', () => {
    expect(contributorIdent({ name: 'Ann Lee', email: 'ann@example.com' })).toBe(
      'Ann Lee <ann@example.com>'
    )
  })
})
