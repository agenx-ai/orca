import { describe, expect, it } from 'vitest'
import { filterScmViewRepos, toggleScmViewRepoFilter } from './scm-views-repo-filter'

const repos = [{ key: 'a' }, { key: 'b' }, { key: 'c' }]
const keys = ['a', 'b', 'c']

describe('filterScmViewRepos', () => {
  it('shows only listed repositories, in list order', () => {
    expect(filterScmViewRepos(repos, ['c', 'a'])).toEqual([{ key: 'a' }, { key: 'c' }])
  })

  it('shows every repository when the filter names none that are listed', () => {
    expect(filterScmViewRepos(repos, ['gone'])).toEqual(repos)
  })
})

describe('toggleScmViewRepoFilter', () => {
  it('hides one repository from the unfiltered list', () => {
    expect(toggleScmViewRepoFilter(keys, null, 'b')).toEqual(['a', 'c'])
  })

  it('returns null once every repository is shown again', () => {
    expect(toggleScmViewRepoFilter(keys, ['a', 'c'], 'b')).toBeNull()
  })

  it('keeps the last shown repository', () => {
    expect(toggleScmViewRepoFilter(keys, ['b'], 'b')).toEqual(['b'])
  })

  it('drops keys that are no longer listed', () => {
    expect(toggleScmViewRepoFilter(keys, ['a', 'gone'], 'c')).toEqual(['a', 'c'])
  })
})
