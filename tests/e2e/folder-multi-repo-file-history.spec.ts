import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import {
  INLINE_BLAME_SELECTOR,
  inlineBlameOnLine
} from './desktop/renderer-probes/git-inline-blame'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { revealViewsHeader, showScmView } from './source-control/scm-panes'

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) } }
  ).trim()
}

function createRepo(root: string, relativePath: string): string {
  const repoPath = path.join(root, relativePath)
  mkdirSync(repoPath, { recursive: true })
  git(repoPath, 'init', '-b', 'main')
  git(repoPath, 'config', 'user.name', 'Orca Test')
  git(repoPath, 'config', 'user.email', 'orca@test.local')
  writeFileSync(path.join(repoPath, 'README.md'), `${relativePath}\n`)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', 'initial')
  return repoPath
}

function commitFile(repoPath: string, file: string, content: string, message: string): void {
  mkdirSync(path.dirname(path.join(repoPath, file)), { recursive: true })
  writeFileSync(path.join(repoPath, file), content)
  git(repoPath, 'add', '.')
  git(repoPath, 'commit', '-m', message)
}

async function openFolderWorkspace(
  orcaPage: Page,
  parentPath: string,
  name: string,
  sourceControl = true
): Promise<string> {
  return orcaPage.evaluate(
    async ({ parentPath: folderPath, name: folderName, sourceControl }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is not available')
      }
      // The floating launcher is position-fixed and can cover sidebar row actions in small windows.
      await store.getState().updateSettings({ floatingTerminalEnabled: false })
      const group = await window.api.projectGroups.create({
        name: folderName,
        parentPath: folderPath,
        createdFrom: 'folder-scan'
      })
      await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const folder = await store
        .getState()
        .createFolderWorkspace(
          { projectGroupId: group.id, name: folderName, folderPath },
          { runtimeEnvironmentId: null }
        )
      if (!folder) {
        throw new Error('folder workspace creation returned nothing')
      }
      const key = `folder:${folder.folderWorkspace.id}`
      const state = store.getState()
      state.setActiveWorktree(key)
      state.setRightSidebarTab(sourceControl ? 'source-control' : 'explorer')
      state.setRightSidebarOpen(sourceControl)
      return key
    },
    { parentPath, name, sourceControl }
  )
}

async function openEditorFile(
  orcaPage: Page,
  workspaceKey: string,
  root: string,
  relativePath: string
): Promise<void> {
  await orcaPage.evaluate(
    ({ worktreeId, filePath, relative }) => {
      window.__store?.getState().openFile({
        filePath,
        relativePath: relative,
        worktreeId,
        language: 'plaintext',
        mode: 'edit'
      })
    },
    {
      worktreeId: workspaceKey,
      filePath: path.join(root, relativePath),
      relative: relativePath.split(path.sep).join('/')
    }
  )
}

test('folder file history follows the editor file, pins it, and follows renames', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-nested-git-file-history-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const appRepo = createRepo(root, 'app-repo')
  commitFile(appRepo, 'src/app.txt', 'one\n', 'app one')
  commitFile(appRepo, 'src/app.txt', 'one\ntwo\n', 'app two')
  git(appRepo, 'mv', 'src/app.txt', 'src/main.txt')
  git(appRepo, 'commit', '-m', 'rename app')
  const notesRepo = createRepo(root, 'notes-repo')
  commitFile(notesRepo, 'notes.txt', 'notes\n', 'notes added')
  writeFileSync(path.join(root, 'loose.txt'), 'loose\n')

  await waitForSessionReady(orcaPage)
  const workspaceKey = await openFolderWorkspace(orcaPage, root, 'Nested Git File History')
  await expect(
    orcaPage.locator('[data-testid="folder-repo-row"][data-relative-path="notes-repo"]')
  ).toBeVisible({ timeout: 60_000 })

  await showScmView(orcaPage, 'fileHistory')
  await expect(orcaPage.locator('[data-scm-pane-id="views"] [data-scm-pane-header]')).toContainText(
    'File History'
  )
  const views = orcaPage.locator('[data-scm-pane-id="views"]')
  const note = views.getByTestId('scm-file-history-note')
  await expect(note).toHaveText('Open a file to see its history')

  // A file outside every repository explains why there is no history.
  await openEditorFile(orcaPage, workspaceKey, root, 'loose.txt')
  await expect(note).toHaveText('loose.txt is not in a repository', { timeout: 30_000 })

  // The editor file maps to its repository; following renames lists commits before the rename.
  await openEditorFile(orcaPage, workspaceKey, root, path.join('app-repo', 'src', 'main.txt'))
  const fileRow = views.getByTestId('scm-file-history-file')
  await expect(fileRow).toContainText('src/main.txt', { timeout: 30_000 })
  await expect(fileRow).toContainText('app-repo')
  const commits = views.getByTestId('scm-commit-row')
  await expect(commits).toHaveCount(3, { timeout: 60_000 })
  await expect(commits.nth(0)).toContainText('rename app')
  await expect(commits.nth(2)).toContainText('app one')
  await expect(commits.filter({ hasText: 'initial' })).toHaveCount(0)

  const follow = orcaPage.getByTestId('scm-file-history-follow')
  await revealViewsHeader(orcaPage)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await follow.click()
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await expect(commits).toHaveCount(1, { timeout: 30_000 })
  await expect(commits.nth(0)).toContainText('rename app')
  await follow.click()
  await expect(commits).toHaveCount(3, { timeout: 30_000 })

  // Pinned, the view keeps its file while the editor moves to another repository's file.
  const pin = orcaPage.getByTestId('scm-file-history-pin')
  await revealViewsHeader(orcaPage)
  await pin.click()
  await expect(pin).toHaveAttribute('aria-pressed', 'true')
  await expect(fileRow).toHaveAttribute('data-pinned', 'true')
  await openEditorFile(orcaPage, workspaceKey, root, path.join('notes-repo', 'notes.txt'))
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('notes.txt', {
    timeout: 30_000
  })
  await expect(fileRow).toContainText('src/main.txt')
  await expect(commits).toHaveCount(3)

  // Unpinned, it follows the editor again.
  await revealViewsHeader(orcaPage)
  await pin.click()
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await expect(fileRow).toContainText('notes.txt', { timeout: 30_000 })
  await expect(fileRow).toContainText('notes-repo')
  await expect(commits).toHaveCount(1, { timeout: 30_000 })
  await expect(commits.nth(0)).toContainText('notes added')

  // A commit expands to its files; a file opens that commit's diff. Unpinned, File History keeps
  // the file it follows instead of moving to the diff it opened (here the file's old name).
  await openEditorFile(orcaPage, workspaceKey, root, path.join('app-repo', 'src', 'main.txt'))
  await expect(commits).toHaveCount(3, { timeout: 60_000 })
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await commits.filter({ hasText: 'app two' }).locator(':scope > button').click()
  const changedFile = views.getByTestId('git-history-commit-file').filter({ hasText: 'app.txt' })
  await expect(changedFile).toBeVisible({ timeout: 30_000 })
  await changedFile.click()
  await expect(orcaPage.locator('.editor-header-path').first()).toContainText('app.txt', {
    timeout: 30_000
  })
  await expect(orcaPage.getByText(/Error loading diff/)).toHaveCount(0)
  await expect(fileRow).toContainText('src/main.txt')
  await expect(fileRow).not.toHaveAttribute('data-pinned', 'true')
  await expect(commits).toHaveCount(3)

  // Another editor file is still followed.
  await openEditorFile(orcaPage, workspaceKey, root, path.join('notes-repo', 'notes.txt'))
  await expect(fileRow).toContainText('notes.txt', { timeout: 30_000 })
})

test('inline blame finds folder repositories with Source Control closed and hides the edited row', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder discovery, loading Monaco, and Git subprocesses all need CI headroom.
  test.setTimeout(180_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-folder-inline-blame-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const rootRepo = createRepo(root, '.')
  commitFile(rootRepo, 'root.txt', 'root line\n', 'root commit')
  const inner = createRepo(root, 'inline-repo')
  commitFile(inner, 'nested.txt', 'first line\nsecond line\n', 'nested commit')

  await orcaPage.setViewportSize({ width: 1280, height: 800 })
  await waitForSessionReady(orcaPage)
  await orcaPage.evaluate(() => window.__store?.getState().updateSettings({ uiLanguage: 'zh' }))
  const workspaceKey = await openFolderWorkspace(orcaPage, root, 'Inline Blame Folder', false)
  const annotation = orcaPage.locator(INLINE_BLAME_SELECTOR)
  const blameOn = (text: string) => () => inlineBlameOnLine(orcaPage, text)
  await openEditorFile(orcaPage, workspaceKey, root, 'root.txt')
  await expect.poll(blameOn('root line'), { timeout: 30_000 }).toContain('root commit')
  expect(await blameOn('root line')()).not.toContain('Orca Test')

  await openEditorFile(orcaPage, workspaceKey, root, path.join('inline-repo', 'nested.txt'))
  const firstLine = orcaPage.locator('.monaco-editor .view-line').filter({ hasText: 'first line' })
  await firstLine.click()
  await expect.poll(blameOn('first line'), { timeout: 30_000 }).toContain('nested commit')
  await orcaPage.keyboard.press('Home')
  await orcaPage.keyboard.insertText('X')
  await expect(firstLine).toContainText('Xfirst line')
  await expect(annotation).toHaveCount(0)
  await orcaPage.keyboard.press('ArrowDown')
  await expect.poll(blameOn('second line')).toContain('nested commit')
  await orcaPage.keyboard.press('ArrowUp')
  await expect.poll(blameOn('Xfirst line')).toContain('未提交的更改')
})
