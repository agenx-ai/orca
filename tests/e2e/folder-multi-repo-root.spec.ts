import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { revealViewsHeader } from './source-control/scm-panes'

function git(ceiling: string, repo: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: ceiling } }
  ).trim()
}

async function openFolder(orcaPage: Page, root: string): Promise<void> {
  await waitForSessionReady(orcaPage)
  await orcaPage.evaluate(async (folderPath) => {
    const store = window.__store!
    await store.getState().updateSettings({ floatingTerminalEnabled: false })
    const group = await window.api.projectGroups.create({
      name: 'Root Git project',
      parentPath: folderPath,
      createdFrom: 'folder-scan'
    })
    await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
    const folder = await store
      .getState()
      .createFolderWorkspace(
        { projectGroupId: group.id, name: 'Root Git workspace', folderPath },
        { runtimeEnvironmentId: null }
      )
    if (!folder) {
      throw new Error('folder workspace creation returned nothing')
    }
    const state = store.getState()
    state.setActiveWorktree(`folder:${folder.folderWorkspace.id}`)
    state.setRightSidebarTab('source-control')
    state.setRightSidebarOpen(true)
  }, root)
}

test('a Folder with only the root checkout uses single-repo Changes, Views and Git Graph', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const fixture = mkdtempSync(join(tmpdir(), 'orca-folder-root-'))
  registerPostElectronShutdownCleanup(async () => rmSync(fixture, { recursive: true, force: true }))
  const root = join(fixture, 'root-checkout')
  mkdirSync(root)
  git(fixture, root, 'init', '-b', 'main')
  const readme = join(root, 'README.md')
  writeFileSync(readme, 'root checkout\n')
  git(fixture, root, 'add', 'README.md')
  git(fixture, root, 'commit', '-m', 'root initial commit')

  await openFolder(orcaPage, root)
  await expect(
    orcaPage.getByTestId('scm-commit-row').filter({ hasText: 'root initial commit' })
  ).toBeVisible({ timeout: 60_000 })
  await expect(orcaPage.locator('[data-scm-pane-id="repositories"]')).toHaveCount(0)

  writeFileSync(readme, 'edited root checkout\n')
  const unstagedReadme = orcaPage
    .locator('[data-testid="source-control-entry"][data-source-control-area="unstaged"]')
    .filter({ hasText: 'README.md' })
  await expect(unstagedReadme).toBeVisible({ timeout: 30_000 })
  const stage = unstagedReadme.getByRole('button', { name: 'Stage' })
  await stage.focus()
  await stage.press('Enter')
  await expect.poll(() => git(fixture, root, 'diff', '--cached', '--name-only')).toBe('README.md')

  await revealViewsHeader(orcaPage)
  await orcaPage.getByTestId('scm-views-open-git-graph').click()
  await expect(
    orcaPage.getByTestId('git-graph-tab').getByText('root initial commit').first()
  ).toBeVisible({ timeout: 30_000 })
})

test('Repositories lists the Folder root before its nested checkout', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: real Git operations against local repositories plus UI round-trips need CI headroom.
  test.setTimeout(180_000)
  const fixture = mkdtempSync(join(tmpdir(), 'orca-folder-root-and-nested-'))
  registerPostElectronShutdownCleanup(async () => rmSync(fixture, { recursive: true, force: true }))
  const root = join(fixture, 'root-checkout')
  const nested = join(root, 'a-nested')
  mkdirSync(nested, { recursive: true })
  git(fixture, root, 'init', '-b', 'main')
  git(fixture, nested, 'init', '-b', 'main')

  await openFolder(orcaPage, root)
  const rows = orcaPage.locator('[data-scm-pane-id="repositories"]').getByTestId('folder-repo-row')
  await expect(rows).toHaveCount(2, { timeout: 60_000 })
  await expect(rows.first()).toContainText('root-checkout')
  await expect(rows.nth(1)).toContainText('a-nested')
})
