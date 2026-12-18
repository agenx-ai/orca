import { afterEach, describe, expect, it } from 'vitest'
import { loadGitHistoryFromExecutor } from './git-history-execution'
import { GIT_HISTORY_FOLLOW_MAX_COMMITS } from './git-history-types'
import { createRealGitHistoryFixture } from './git-history-real-git.test-fixture'

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
})

async function createFileHistoryWithCommits(count: number, oldestAuthor = 'Bob') {
  const { root, git, cleanup } = await createRealGitHistoryFixture('orca-history-follow-limit-')
  cleanups.push(cleanup)
  await git(['init', '--quiet'], root)
  await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], root)
  await git(['config', 'commit.gpgsign', 'false'], root)
  await git(['config', 'core.hooksPath', ''], root)
  const stream: string[] = []
  for (let index = 0; index < count; index += 1) {
    const author = index === 0 ? oldestAuthor : 'Bob'
    const email = `${author.toLowerCase()}@example.test`
    const subject = `c${index}`
    const content = `content ${index}`
    stream.push(
      'commit refs/heads/main',
      `mark :${index + 1}`,
      `author ${author} <${email}> ${1000000000 + index} +0000`,
      `committer ${author} <${email}> ${1000000000 + index} +0000`,
      `data ${Buffer.byteLength(subject)}`,
      subject,
      ...(index > 0 ? [`from :${index}`] : []),
      'M 100644 inline file.txt',
      `data ${Buffer.byteLength(content)}`,
      content
    )
  }
  await git(['fast-import', '--quiet'], root, `${stream.join('\n')}\n`)
  return { root, git }
}

describe('followed file history read limit', () => {
  it('pages a followed file up to the 1000-commit read limit', async () => {
    const exact = await createFileHistoryWithCommits(GIT_HISTORY_FOLLOW_MAX_COMMITS)
    const exactPage = await loadGitHistoryFromExecutor(exact.git, exact.root, {
      path: 'file.txt',
      follow: true,
      limit: 200,
      skip: 800
    })
    expect(exactPage.items).toHaveLength(200)
    expect(exactPage.items.at(-1)?.subject).toBe('c0')
    expect(exactPage.hasMore).toBe(false)

    const over = await createFileHistoryWithCommits(GIT_HISTORY_FOLLOW_MAX_COMMITS + 1)
    const overPage = await loadGitHistoryFromExecutor(over.git, over.root, {
      path: 'file.txt',
      follow: true,
      limit: 200,
      skip: 800
    })
    expect(overPage.items).toHaveLength(200)
    expect(overPage.items.at(-1)?.subject).toBe('c1')
    expect(overPage.items.map((item) => item.subject)).not.toContain('c0')
    expect(overPage.hasMore).toBe(false)
  })

  it('does not look past the first 1000 commits when none match the author filter', async () => {
    const repo = await createFileHistoryWithCommits(GIT_HISTORY_FOLLOW_MAX_COMMITS + 1, 'Alice')

    const alicePage = await loadGitHistoryFromExecutor(repo.git, repo.root, {
      path: 'file.txt',
      follow: true,
      author: 'Alice',
      limit: 200
    })
    expect(alicePage.items).toEqual([])
    expect(alicePage.hasMore).toBe(false)

    const bobPage = await loadGitHistoryFromExecutor(repo.git, repo.root, {
      path: 'file.txt',
      follow: true,
      author: 'Bob',
      limit: 200,
      skip: 800
    })
    expect(bobPage.items).toHaveLength(200)
    expect(bobPage.items.at(-1)?.subject).toBe('c1')
    expect(bobPage.hasMore).toBe(false)
  })
})
