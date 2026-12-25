// LFS image previews read only verified local objects; anything else shows the stored pointer (GIT-047).
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GitDiffResult } from '../../../../shared/git/diff/git-diff-compare-types'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { getBranchDiff } from '../comparisons/branch-diff'
import { getCommitDiff } from '../comparisons/commit-diff'
import { getRefWorkingTreeDiff } from '../comparisons/ref-working-tree-diff'
import { getDiff } from './file-diff'

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYIRIBAAKsASUITZvHAAAAAElFTkSuQmCC',
  'base64'
)
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgj+oBAAFxAPbk18OvAAAAAElFTkSuQmCC',
  'base64'
)
const PNG_BASE64_BYTES = 92

let repo = ''
let smudgeMarker = ''

const git = async (...args: string[]): Promise<string> =>
  (await gitExecFileAsync(args, { cwd: repo })).stdout.trim()

function pointerTo(bytes: Buffer): string {
  const oid = createHash('sha256').update(bytes).digest('hex')
  return `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${bytes.length}\n`
}

async function cacheObject(bytes: Buffer): Promise<void> {
  const oid = createHash('sha256').update(bytes).digest('hex')
  const file = join(repo, '.git', 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, bytes)
}

async function commitFile(path: string, contents: string | Buffer): Promise<string> {
  await writeFile(join(repo, path), contents)
  await git('add', '--', path)
  await git('commit', '-qm', `write ${path}`)
  return git('rev-parse', 'HEAD')
}

/** Every LFS repo has this filter; the real smudge downloads a missing object. */
async function installSmudgeFilter(pattern: string): Promise<void> {
  smudgeMarker = join(repo, 'smudge-ran')
  await git('config', 'filter.lfs.smudge', `sh -c 'touch smudge-ran; cat'`)
  await git('config', 'filter.lfs.required', 'true')
  await writeFile(join(repo, '.gitattributes'), `${pattern} filter=lfs diff=lfs merge=lfs -text\n`)
}

type ReadDiff = (
  from: string,
  to: string,
  path: string,
  maxContentBytes?: number
) => Promise<GitDiffResult>

// HEAD is `to` and the index holds the same blob, so the staged read first moves HEAD to `from`.
const readStaged: ReadDiff = async (from, _to, path, maxContentBytes) => {
  await git('reset', '-q', '--soft', from)
  return getDiff(repo, path, true, false, { maxContentBytes })
}
const readCommit: ReadDiff = (from, to, filePath, maxContentBytes) =>
  getCommitDiff(repo, { commitOid: to, parentOid: from, filePath }, { maxContentBytes })
const readBranch: ReadDiff = (from, to, filePath, maxContentBytes) =>
  getBranchDiff(repo, { headOid: to, mergeBase: from, filePath }, { maxContentBytes })

const preview = (original: Buffer, modified: Buffer) => ({
  kind: 'binary',
  isImage: true,
  originalIsBinary: true,
  modifiedIsBinary: true,
  originalContent: original.toString('base64'),
  modifiedContent: modified.toString('base64')
})
const pointers = (original: string, modified: string) => ({
  kind: 'text',
  originalContent: original,
  modifiedContent: modified
})

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'orca-lfs-diff-'))
  await git('init', '-q')
  await git('config', 'user.name', 'Fixture')
  await git('config', 'user.email', 'fixture@example.invalid')
  await git('config', 'commit.gpgsign', 'false')
  await git('config', 'core.autocrlf', 'false')
})

afterEach(() => removeTree(repo))

describe.each([
  ['staged', readStaged],
  ['commit', readCommit],
  ['branch', readBranch]
])('LFS image pointers in a %s diff', (_name, readDiff) => {
  it('previews cached objects without running the smudge filter', async () => {
    const from = await commitFile('a.png', pointerTo(PNG_A))
    const to = await commitFile('a.png', pointerTo(PNG_B))
    await cacheObject(PNG_A)
    await cacheObject(PNG_B)
    await installSmudgeFilter('*.png')

    expect(await readDiff(from, to, 'a.png')).toMatchObject(preview(PNG_A, PNG_B))
    expect(existsSync(smudgeMarker)).toBe(false)
  })

  it('shows both pointers, still without the filter, when either object is not cached', async () => {
    const from = await commitFile('a.png', pointerTo(PNG_A))
    const to = await commitFile('a.png', pointerTo(PNG_B))
    await cacheObject(PNG_A)
    await installSmudgeFilter('*.png')

    expect(await readDiff(from, to, 'a.png')).toMatchObject(
      pointers(pointerTo(PNG_A), pointerTo(PNG_B))
    )
    expect(existsSync(smudgeMarker)).toBe(false)
  })

  it('shows the pointer beside either side that holds readable text', async () => {
    const image = await commitFile('a.png', pointerTo(PNG_A))
    const text = await commitFile('a.png', 'not an image\n')
    const imageAgain = await commitFile('a.png', pointerTo(PNG_A))
    await cacheObject(PNG_A)

    expect(await readDiff(text, imageAgain, 'a.png')).toMatchObject(
      pointers('not an image\n', pointerTo(PNG_A))
    )
    await git('reset', '-q', '--hard', text)
    expect(await readDiff(image, text, 'a.png')).toMatchObject(
      pointers(pointerTo(PNG_A), 'not an image\n')
    )
  })

  it('keeps pointers when the two images together exceed the transport budget', async () => {
    const from = await commitFile('a.png', pointerTo(PNG_A))
    const to = await commitFile('a.png', pointerTo(PNG_B))
    await cacheObject(PNG_A)
    await cacheObject(PNG_B)

    // Each image alone fits this budget.
    expect(await readDiff(from, to, 'a.png', 2 * PNG_BASE64_BYTES - 1)).toMatchObject(
      pointers(pointerTo(PNG_A), pointerTo(PNG_B))
    )
    await git('reset', '-q', '--soft', to)
    expect(await readDiff(from, to, 'a.png', 1_000_000)).toMatchObject(preview(PNG_A, PNG_B))
  })
})

describe('LFS objects that are not previewed', () => {
  async function expectPointer(path: string, object: Buffer): Promise<void> {
    await cacheObject(object)
    const commitOid = await commitFile(path, pointerTo(object))
    expect(await getCommitDiff(repo, { commitOid, parentOid: null, filePath: path })).toMatchObject(
      pointers('', pointerTo(object))
    )
  }

  it.each(['a.svg', 'a.pdf', 'a.txt'])('keeps the pointer for non-raster path %s', (path) =>
    expectPointer(path, PNG_A)
  )

  it('keeps the pointer when the object is not a raster image', () =>
    expectPointer('a.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))

  it('keeps the pointer when the image dimensions exceed the preview limit', () => {
    const huge = Buffer.from(PNG_A)
    huge.writeUInt32BE(40_000, 16)
    return expectPointer('a.png', huge)
  })

  it('keeps the pointer when the object is larger than the diff read cap', () =>
    expectPointer('a.png', Buffer.concat([PNG_A, Buffer.alloc(10 * 1024 * 1024)])))
})

it('previews an unstaged image replaced on disk, and shows the pointer once the disk side is text', async () => {
  await commitFile('a.png', pointerTo(PNG_A))
  await cacheObject(PNG_A)
  await writeFile(join(repo, 'a.png'), PNG_B)
  expect(await getDiff(repo, 'a.png', false)).toMatchObject(preview(PNG_A, PNG_B))

  await writeFile(join(repo, 'a.png'), 'edited by hand\n')
  const text = await getDiff(repo, 'a.png', false)
  expect(text).toMatchObject(pointers(pointerTo(PNG_A), 'edited by hand\n'))
  // Without a filter, checkout writes this very pointer, so it can be reverted to.
  expect(text).not.toHaveProperty('originalConversionFailed')
})

type ReadWorkingTreeDiff = (path: string) => Promise<GitDiffResult>
const readUnstaged: ReadWorkingTreeDiff = (path) => getDiff(repo, path, false)
const readAgainstHead: ReadWorkingTreeDiff = (path) => getDiff(repo, path, false, true)
const readAgainstRef: ReadWorkingTreeDiff = async (filePath) =>
  getRefWorkingTreeDiff(repo, { commitOid: await git('rev-parse', 'HEAD'), filePath })

describe.each([
  ['unstaged', readUnstaged],
  ['HEAD to working tree', readAgainstHead],
  ['ref to working tree', readAgainstRef]
])('LFS-filtered images, %s', (_name, readDiff) => {
  it('previews the cached object without running the smudge filter', async () => {
    await commitFile('a.png', pointerTo(PNG_A))
    await cacheObject(PNG_A)
    await installSmudgeFilter('*.png')
    await writeFile(join(repo, 'a.png'), PNG_B)

    expect(await readDiff('a.png')).toMatchObject(preview(PNG_A, PNG_B))
    expect(existsSync(smudgeMarker)).toBe(false)
  })

  it('shows both pointers when the disk holds one, and never reverts to an unconverted pointer', async () => {
    await commitFile('a.png', pointerTo(PNG_A))
    await cacheObject(PNG_A)
    await installSmudgeFilter('*.png')
    await writeFile(join(repo, 'a.png'), pointerTo(PNG_B))

    expect(await readDiff('a.png')).toMatchObject({
      ...pointers(pointerTo(PNG_A), pointerTo(PNG_B)),
      originalConversionFailed: true
    })
    expect(existsSync(smudgeMarker)).toBe(false)
  })

  it.each([
    ['an object that is not cached', pointerTo(PNG_A)],
    ['an object past the read cap', pointerTo(PNG_A).replace(/size \d+/, 'size 99999999')],
    [
      'a pointer with extensions',
      pointerTo(PNG_A).replace('oid ', `ext-0-crop sha256:${'0'.repeat(64)}\noid `)
    ]
  ])('does not download %s', async (_label, pointer) => {
    await commitFile('a.png', pointer)
    await installSmudgeFilter('*.png')
    await writeFile(join(repo, 'a.png'), 'edited by hand\n')

    expect(await readDiff('a.png')).toMatchObject({
      ...pointers(pointer, 'edited by hand\n'),
      originalConversionFailed: true
    })
    expect(existsSync(smudgeMarker)).toBe(false)
  })

  it.each([
    ['a non-raster path', 'a.svg', pointerTo(PNG_A), 'lfs'],
    ['an image stored without a pointer', 'a.png', 'plain text\n', 'lfs'],
    ['another filter driver', 'a.png', pointerTo(PNG_A), 'case']
  ])('still converts %s as checkout does', async (_label, path, stored, driver) => {
    await commitFile(path, stored)
    await git('config', `filter.${driver}.smudge`, 'tr a-z A-Z')
    await writeFile(join(repo, '.gitattributes'), `${path} filter=${driver}\n`)
    await writeFile(join(repo, path), 'edited by hand\n')

    const diff = await readDiff(path)
    expect(diff).toMatchObject(pointers(stored.toUpperCase(), 'edited by hand\n'))
    expect(diff).not.toHaveProperty('originalConversionFailed')
  })
})

describe('LFS images between a ref and the working tree', () => {
  it('shows both pointers, still editable, when the disk holds only a pointer', async () => {
    await commitFile('a.png', pointerTo(PNG_A))
    await cacheObject(PNG_A)
    await writeFile(join(repo, 'a.png'), pointerTo(PNG_B))

    const diff = await readAgainstRef('a.png')
    expect(diff).toMatchObject({
      ...pointers(pointerTo(PNG_A), pointerTo(PNG_B)),
      workingTreeEditable: true
    })
    expect(diff).not.toHaveProperty('originalConversionFailed')
  })

  it('previews the committed image read-only once the file is deleted', async () => {
    await commitFile('a.png', pointerTo(PNG_A))
    await cacheObject(PNG_A)
    await rm(join(repo, 'a.png'))

    expect(await readAgainstRef('a.png')).toMatchObject({
      kind: 'binary',
      originalIsBinary: true,
      originalContent: PNG_A.toString('base64'),
      modifiedContent: '',
      modifiedDeleted: true,
      workingTreeEditable: false
    })
  })
})
