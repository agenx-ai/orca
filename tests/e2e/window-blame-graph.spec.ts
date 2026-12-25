import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { hoverInlineBlame, inlineBlameOnLine } from './desktop/renderer-probes/git-inline-blame'
import { dismissSetupScriptPrompts } from './workspaces/sidebar/sidebar-setup-prompt'
import { findPageByWindowKey } from './golden-journeys/multi-window/multi-window-golden-assertions'
import {
  attachGitRepo,
  claimNewWindow
} from './golden-journeys/multi-window/multi-window-golden-steps'

test.use({ seedTestRepo: false })

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }
  }).trim()
}

test('blame in a secondary window reveals the exact commit in Git Graph and opens its diff in that window and repository', async ({
  orcaPage,
  electronApp,
  registerPostElectronShutdownCleanup
}) => {
  // Why: a secondary Electron window, Monaco blame hover, Git Graph reveal and commit diff need CI headroom.
  test.setTimeout(240_000)
  const root = mkdtempSync(path.join(os.tmpdir(), 'orca-window-blame-graph-'))
  registerPostElectronShutdownCleanup(async () => rmSync(root, { recursive: true, force: true }))
  const repo = path.join(root, 'graph-repo')
  mkdirSync(repo)
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Orca Test')
  git(repo, 'config', 'user.email', 'orca@test.local')
  const sample = path.join(repo, 'sample.ts')
  writeFileSync(sample, 'const alpha = 1\nconst beta = 1\nconst gamma = 1\n')
  git(repo, 'add', 'sample.ts')
  git(repo, 'commit', '-m', 'Initial sample')
  const initialSha = git(repo, 'rev-parse', 'HEAD')
  writeFileSync(sample, 'const alpha = 1\nconst beta = 2\nconst gamma = 1\n')
  git(repo, 'commit', '-am', 'Middle change')
  const middleSha = git(repo, 'rev-parse', 'HEAD')
  writeFileSync(sample, 'const alpha = 1\nconst beta = 2\nconst gamma = 3\n')
  git(repo, 'commit', '-am', 'Head change')

  await orcaPage.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(orcaPage)
  await dismissSetupScriptPrompts(orcaPage)
  const attached = await attachGitRepo(orcaPage, repo, 1)
  const worktreeId = attached.primaryWorktreeId
  await dismissSetupScriptPrompts(orcaPage)

  const childWindowKey = await claimNewWindow(orcaPage, {
    kind: 'workspace',
    hostId: 'local',
    workspaceKey: worktreeId
  })
  const child = await findPageByWindowKey(electronApp, childWindowKey)
  await child.waitForLoadState('domcontentloaded')
  await child.setViewportSize({ width: 1400, height: 900 })
  await waitForSessionReady(child)
  await expect(child.getByTestId('titlebar-move-back')).toBeVisible({ timeout: 20_000 })
  await dismissSetupScriptPrompts(child)
  expect(await orcaPage.evaluate(() => window.api?.ownership?.windowKind ?? null)).toBe('main')
  expect(await child.evaluate(() => window.api?.ownership?.windowKind ?? null)).not.toBe('main')

  await child.evaluate(
    async ({ repoId, worktreeId: targetWorktreeId, filePath }) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is not available')
      }
      await store.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
      await store.getState().fetchWorktrees(repoId)
      const state = store.getState()
      state.setActiveWorktree(targetWorktreeId)
      state.setRightSidebarOpen(false)
      state.setSidebarOpen(false)
      state.openFile({
        filePath,
        relativePath: 'sample.ts',
        worktreeId: targetWorktreeId,
        language: 'typescript',
        mode: 'edit'
      })
    },
    { repoId: attached.repoId, worktreeId, filePath: sample }
  )

  const betaLine = child.locator('.monaco-editor .view-line').filter({ hasText: 'const beta = 2' })
  await expect(betaLine).toBeVisible({ timeout: 30_000 })
  await betaLine.click()
  await expect
    .poll(() => inlineBlameOnLine(child, 'const beta = 2'), { timeout: 30_000 })
    .toContain('Middle change')
  await hoverInlineBlame(child, 'const beta = 2')
  const hover = child.locator('.monaco-editor .monaco-hover:visible')
  const openGraphLink = hover.locator('a[title="Open in Git Graph"]')
  await expect(openGraphLink).toBeVisible({ timeout: 30_000 })
  await openGraphLink.click()

  const graph = child.getByTestId('git-graph-tab')
  await expect(graph).toBeVisible({ timeout: 30_000 })
  const currentRow = graph.locator('[data-current="true"]')
  await expect(currentRow).toContainText('Middle change', { timeout: 30_000 })
  await expect(graph.getByRole('heading', { name: 'Middle change' })).toBeVisible({
    timeout: 30_000
  })
  await expect(graph.getByText(middleSha, { exact: true })).toBeVisible()
  await expect(graph.getByRole('button', { name: 'Head change' })).toBeVisible()
  await expect(orcaPage.getByTestId('git-graph-tab')).toHaveCount(0)
  expect(
    await child.evaluate((targetWorktreeId) => {
      const state = window.__store?.getState()
      return (
        state?.openFiles.some(
          (file) => file.mode === 'git-graph' && file.worktreeId === targetWorktreeId
        ) ?? false
      )
    }, worktreeId)
  ).toBe(true)
  expect(
    await orcaPage.evaluate((targetWorktreeId) => {
      const state = window.__store?.getState()
      return (
        state?.openFiles.some(
          (file) => file.mode === 'git-graph' && file.worktreeId === targetWorktreeId
        ) ?? false
      )
    }, worktreeId)
  ).toBe(false)

  const commitFile = graph.getByTestId('git-history-commit-file').filter({ hasText: 'sample.ts' })
  await expect(commitFile).toBeVisible({ timeout: 30_000 })
  await commitFile.click()
  await expect(
    child
      .locator('.modified-in-monaco-diff-editor .view-line:visible')
      .filter({ hasText: 'const beta = 2' })
      .first()
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    child
      .locator('.original-in-monaco-diff-editor .view-line:visible')
      .filter({ hasText: 'const beta = 1' })
      .first()
  ).toBeVisible({ timeout: 30_000 })
  await expect(child.getByText(/Error loading diff/)).toHaveCount(0)

  const childDiff = await child.evaluate((targetWorktreeId) => {
    const state = window.__store?.getState()
    const entry = state?.openFiles.find(
      (file) =>
        file.mode === 'diff' &&
        file.diffSource === 'commit' &&
        file.worktreeId === targetWorktreeId &&
        file.relativePath === 'sample.ts'
    )
    return entry
      ? {
          worktreeId: entry.worktreeId,
          relativePath: entry.relativePath,
          commitOid: entry.commitCompare?.commitOid ?? null,
          parentOid: entry.commitCompare?.parentOid ?? null
        }
      : null
  }, worktreeId)
  expect(childDiff).toMatchObject({
    worktreeId,
    relativePath: 'sample.ts',
    commitOid: middleSha,
    parentOid: initialSha
  })
  expect(
    await orcaPage.evaluate((targetWorktreeId) => {
      const state = window.__store?.getState()
      return (
        state?.openFiles.some(
          (file) =>
            file.mode === 'diff' &&
            file.diffSource === 'commit' &&
            file.worktreeId === targetWorktreeId &&
            file.relativePath === 'sample.ts'
        ) ?? false
      )
    }, worktreeId)
  ).toBe(false)
  await expect(
    orcaPage
      .locator('.modified-in-monaco-diff-editor .view-line:visible')
      .filter({ hasText: 'const beta = 2' })
  ).toHaveCount(0)
})
