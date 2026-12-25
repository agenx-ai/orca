import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stageFileContent } from './stage-content'
import { GIT_STAGE_CONTENT_FILTERED_MESSAGE } from '../../../../shared/source-control/runtime/source-control-runtime-capabilities'

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' })
}

describe('stageFileContent', () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'orca-stage-content-'))
    git(repo, ['init'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    // Git for Windows defaults to core.autocrlf=true, which would rewrite the index bytes asserted here.
    git(repo, ['config', 'core.autocrlf', 'false'])
  })

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true })
  })

  it('writes the index entry only, keeping its mode and the working file', async () => {
    await writeFile(path.join(repo, 'run.sh'), 'a\nb\n')
    git(repo, ['add', 'run.sh'])
    git(repo, ['update-index', '--chmod=+x', 'run.sh'])
    git(repo, ['commit', '-m', 'initial'])
    await writeFile(path.join(repo, 'run.sh'), 'a\nB\nc\n')

    await stageFileContent(repo, 'run.sh', 'a\nB\n')

    expect(git(repo, ['show', ':run.sh'])).toBe('a\nB\n')
    expect(git(repo, ['ls-files', '--stage', 'run.sh'])).toMatch(/^100755 /)
    expect(await readFile(path.join(repo, 'run.sh'), 'utf-8')).toBe('a\nB\nc\n')
  })

  it('adds a path the index lacks as a plain file, whatever the working file mode', async () => {
    git(repo, ['commit', '--allow-empty', '-m', 'initial'])
    await mkdir(path.join(repo, 'sub dir'))
    await writeFile(path.join(repo, 'sub dir', 'plain.txt'), 'one\ntwo\n')
    await writeFile(path.join(repo, 'tool.sh'), 'x\ny\n')
    await chmod(path.join(repo, 'tool.sh'), 0o755)

    await stageFileContent(repo, 'sub dir/plain.txt', 'one\n')
    await stageFileContent(repo, 'tool.sh', 'x\n')

    expect(git(repo, ['show', ':sub dir/plain.txt'])).toBe('one\n')
    expect(git(repo, ['ls-files', '--stage', 'sub dir/plain.txt'])).toMatch(/^100644 /)
    expect(git(repo, ['ls-files', '--stage', 'tool.sh'])).toMatch(/^100644 /)
  })

  it('stores the text byte for byte, including CRLF and a missing final newline', async () => {
    await writeFile(path.join(repo, 'f.txt'), 'a\r\nb\r\n')
    git(repo, ['add', 'f.txt'])
    git(repo, ['commit', '-m', 'initial'])

    await stageFileContent(repo, 'f.txt', 'a\r\nb')

    expect(git(repo, ['cat-file', '-p', ':f.txt'])).toBe('a\r\nb')
  })

  it('refuses a path with a filter or textconv and leaves its index entry', async () => {
    await writeFile(
      path.join(repo, '.gitattributes'),
      'enc.bin filter=crypt\nbool.bin filter\nconv.txt diff=conv\nplain.txt diff=noconv\n'
    )
    git(repo, ['config', 'diff.conv.textconv', 'cat'])
    for (const name of ['enc.bin', 'bool.bin', 'conv.txt', 'plain.txt']) {
      await writeFile(path.join(repo, name), 'a\n')
    }
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'initial'])

    for (const name of ['enc.bin', 'conv.txt']) {
      await expect(stageFileContent(repo, name, 'b\n')).rejects.toThrow(
        GIT_STAGE_CONTENT_FILTERED_MESSAGE
      )
      expect(git(repo, ['show', `:${name}`])).toBe('a\n')
    }
    // A boolean `filter` (set, no driver name) and a diff driver without textconv show the blob itself.
    for (const name of ['bool.bin', 'plain.txt']) {
      await stageFileContent(repo, name, 'b\n')
      expect(git(repo, ['show', `:${name}`])).toBe('b\n')
    }
  })

  it("refuses a staged rename whose source has textconv, as the diff's HEAD side used it", async () => {
    await writeFile(path.join(repo, '.gitattributes'), '*.old diff=conv\n')
    git(repo, ['config', 'diff.conv.textconv', 'cat'])
    const text = 'one\ntwo\nthree\nfour\n'
    await writeFile(path.join(repo, 'a.old'), text)
    await writeFile(path.join(repo, 'b.dat'), text.toUpperCase())
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'initial'])
    git(repo, ['mv', 'a.old', 'a.txt'])
    git(repo, ['mv', 'b.dat', 'b.txt'])

    await expect(stageFileContent(repo, 'a.txt', 'one\n')).rejects.toThrow(
      GIT_STAGE_CONTENT_FILTERED_MESSAGE
    )
    expect(git(repo, ['show', ':a.txt'])).toBe(text)
    // A rename from a path without textconv stages as usual.
    await stageFileContent(repo, 'b.txt', 'ONE\n')
    expect(git(repo, ['show', ':b.txt'])).toBe('ONE\n')
  })
})
