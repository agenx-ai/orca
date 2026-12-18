import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SNAPSHOT_END,
  buildSnapshotScript,
  diffSnapshots,
  parseSnapshotFrame
} from './filesystem-watcher-wsl-snapshot'

let roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
  roots = []
})

async function readFirstWslSnapshotFrame(script: string, root: string): Promise<string> {
  const child = spawn('sh', ['-c', script, 'sh', root], { stdio: ['ignore', 'pipe', 'ignore'] })
  let output = ''
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('snapshot frame timed out')), 10_000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        output += chunk
        const startMarker = '\0\x1e\0'
        const start = output.indexOf(startMarker)
        const end = output.indexOf(SNAPSHOT_END, start + startMarker.length)
        if (start === -1 || end === -1) {
          return
        }
        clearTimeout(timer)
        resolve(output.slice(start + startMarker.length, end))
      })
      child.once('error', reject)
    })
  } finally {
    child.kill('SIGKILL')
  }
}

describe('WSL snapshot watcher filtering', () => {
  it.skipIf(process.platform !== 'linux')(
    'reports the .git marker while pruning its contents and dependency trees',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'orca-wsl-snapshot-'))
      roots.push(root)
      await mkdir(join(root, 'repo', '.git', 'objects'), { recursive: true })
      await writeFile(join(root, 'repo', '.git', 'HEAD'), 'ref: refs/heads/main\n')
      await writeFile(join(root, 'repo', '.git', 'objects', 'blob'), 'blob\n')
      await mkdir(join(root, 'repo', 'node_modules', 'pkg'), { recursive: true })
      await writeFile(join(root, 'repo', 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
      await mkdir(join(root, 'other'), { recursive: true })
      await writeFile(join(root, 'repo', 'file.txt'), 'hello\n')
      await writeFile(join(root, 'other', 'plain.txt'), 'plain\n')

      const frame = await readFirstWslSnapshotFrame(
        buildSnapshotScript(['.git', 'node_modules']),
        root
      )
      const snapshot = parseSnapshotFrame(frame, 'Ubuntu')
      const paths = [...snapshot.keys()]

      expect(paths).toContain(`\\\\wsl.localhost\\Ubuntu${root.replace(/\//g, '\\')}\\repo\\.git`)
      expect(paths).toContain(
        `\\\\wsl.localhost\\Ubuntu${root.replace(/\//g, '\\')}\\repo\\file.txt`
      )
      expect(paths).toContain(
        `\\\\wsl.localhost\\Ubuntu${root.replace(/\//g, '\\')}\\other\\plain.txt`
      )
      expect(paths.filter((entry) => entry.includes('\\.git'))).toEqual([
        `\\\\wsl.localhost\\Ubuntu${root.replace(/\//g, '\\')}\\repo\\.git`
      ])
      expect(paths.some((entry) => entry.includes('node_modules'))).toBe(false)
    }
  )

  it('emits create, delete and update events for the .git marker itself', () => {
    const marker = '\\\\wsl.localhost\\Ubuntu\\repo\\.git'
    const before = parseSnapshotFrame('f\t100\t/repo/file.txt', 'Ubuntu')
    const created = parseSnapshotFrame(
      ['d\t100\t/repo/.git', 'f\t100\t/repo/file.txt'].join('\0'),
      'Ubuntu'
    )
    expect(diffSnapshots(before, created).map((event) => [event.type, event.path])).toEqual([
      ['create', marker]
    ])

    const updated = parseSnapshotFrame(
      ['d\t101\t/repo/.git', 'f\t100\t/repo/file.txt'].join('\0'),
      'Ubuntu'
    )
    expect(diffSnapshots(created, updated).map((event) => [event.type, event.path])).toEqual([
      ['update', marker]
    ])

    const deleted = parseSnapshotFrame('f\t100\t/repo/file.txt', 'Ubuntu')
    expect(diffSnapshots(updated, deleted).map((event) => [event.type, event.path])).toEqual([
      ['delete', marker]
    ])
  })
})
