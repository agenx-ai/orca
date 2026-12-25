import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Locator,
  type Page
} from '@stablyai/playwright-test'
import { test } from './desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from './desktop/renderer-probes/store'
import { getOrcaElectronLaunchArgs } from './desktop/electron-fixtures/electron-launch-args'
import {
  cleanupE2EDaemons,
  stopServeElectronAppForE2E
} from './desktop/electron-fixtures/electron-process-shutdown'
import { isolatedServeProfile } from './remote/paired-runtime/client-hosts/orca-serve-cli-host'
import { launchPairedElectronClient } from './remote/paired-runtime/client-hosts/paired-electron-client'
import { showScmView } from './source-control/scm-panes'

type ServeHost = { offer: { pairingUrl: string }; dispose: () => Promise<void> }

/** A headless `orca serve` host on its own profile, launched like the CLI's Electron serve. */
async function startServeHost(): Promise<ServeHost> {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'orca-e2e-scm-edit-save-serve-'))
  let app: ElectronApplication | undefined
  // Also runs when the launch itself fails, so the profile never outlives the host.
  const dispose = async (): Promise<void> => {
    if (app) {
      await stopServeElectronAppForE2E(app)
    }
    await cleanupE2EDaemons(userDataDir)
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  try {
    const { env } = isolatedServeProfile(userDataDir, {
      NODE_ENV: 'development',
      ORCA_E2E_ENFORCE_SINGLE_INSTANCE_LOCK: '1',
      ORCA_E2E_HEADLESS: '1'
    })
    const mainPath = path.join(process.cwd(), 'out', 'main', 'index.js')
    app = await electron.launch({
      args: [
        ...getOrcaElectronLaunchArgs(mainPath, false),
        '--serve',
        '--serve-json',
        '--serve-port',
        '0',
        '--serve-pairing-address',
        '127.0.0.1'
      ],
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)
      )
    })
    const stdout = app.process().stdout
    if (!stdout) {
      throw new Error('orca serve has no stdout')
    }
    let text = ''
    const pairingUrl = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`orca serve not ready: ${text}`)), 120_000)
      stdout.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8')
        const match = /"url"\s*:\s*"(orca:\/\/[^"]+)"/.exec(text)
        if (match) {
          clearTimeout(timer)
          resolve(match[1])
        }
      })
    })
    return { offer: { pairingUrl }, dispose }
  } catch (error) {
    await dispose().catch(() => undefined)
    throw error
  }
}

function git(ceiling: string, repo: string, ...args: string[]): string {
  return execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=Orca Test', '-c', 'user.email=orca@test.local', ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: ceiling } }
  ).trim()
}

/** A repository with one unstaged and one staged modification. */
function createRepo(ceiling: string, repo: string, prefix: string): void {
  mkdirSync(repo, { recursive: true })
  git(ceiling, repo, 'init', '-b', 'main')
  for (const name of ['unstaged', 'staged']) {
    writeFileSync(path.join(repo, `${prefix}-${name}.txt`), `${prefix} ${name} base\n`)
  }
  git(ceiling, repo, 'add', '.')
  git(ceiling, repo, 'commit', '-m', `${prefix} initial`)
  for (const name of ['unstaged', 'staged']) {
    writeFileSync(path.join(repo, `${prefix}-${name}.txt`), `${prefix} ${name} edited\n`)
  }
  git(ceiling, repo, 'add', `${prefix}-staged.txt`)
}

/** A folder that is itself a repository and holds a nested one. */
function createFolderFixture(prefix: string): { fixture: string; folder: string; nested: string } {
  const fixture = mkdtempSync(path.join(os.tmpdir(), prefix))
  const folder = path.join(fixture, 'folder')
  const nested = path.join(folder, 'nested-repo')
  createRepo(fixture, folder, 'root')
  writeFileSync(path.join(folder, '.gitignore'), 'nested-repo/\n')
  createRepo(fixture, nested, 'nested')
  return { fixture, folder, nested }
}

/** Opens `folderPath` as a folder workspace owned by this app, or by a paired runtime. */
async function openFolder(
  page: Page,
  folderPath: string,
  runtimeEnvironmentId: string | null
): Promise<void> {
  await waitForSessionReady(page)
  await page.evaluate(
    async ({ folderPath, runtimeEnvironmentId }) => {
      const store = window.__store!
      // Format on Save runs on every save, so each one also proves formatting reaches the file.
      await store
        .getState()
        .updateSettings({ floatingTerminalEnabled: false, editorFormatOnSave: true })
      const name = 'SCM edit save workspace'
      const groupId = runtimeEnvironmentId
        ? (await store.getState().createProjectGroup(name, `runtime:${runtimeEnvironmentId}`))?.id
        : (
            await window.api.projectGroups.create({
              name,
              parentPath: folderPath,
              createdFrom: 'folder-scan'
            })
          ).id
      if (!groupId) {
        throw new Error('project group creation returned nothing')
      }
      await store.getState().fetchProjectGroups({ runtimeEnvironmentId, throwOnError: true })
      const folder = await store
        .getState()
        .createFolderWorkspace(
          { projectGroupId: groupId, name, folderPath },
          { runtimeEnvironmentId }
        )
      if (!folder) {
        throw new Error('folder workspace creation returned nothing')
      }
      const state = store.getState()
      state.setActiveWorktree(`folder:${folder.folderWorkspace.id}`)
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
      // Why: the editor needs room beside Source Control in the small test window.
      state.setSidebarOpen(false)
    },
    { folderPath, runtimeEnvironmentId }
  )
}

function entry(page: Page, area: 'staged' | 'unstaged', name: string): Locator {
  return page
    .locator(`[data-testid="source-control-entry"][data-source-control-area="${area}"]`)
    .filter({ hasText: name })
}

/** Appends a line to the document once `editor` shows `loaded`. */
async function appendLine(
  page: Page,
  editor: Locator,
  loaded: string,
  text: string
): Promise<void> {
  const lines = editor.locator('.view-lines:not(.line-delete)')
  await expect(lines).toContainText(loaded, { timeout: 30_000 })
  // Why: Monaco paints its layout and diff on animation frames, which a background window gets
  // rarely; text can show before them, and a click then lands on what the next frame moves.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
  // Why: Monaco's mouse layer covers its lines, so the click lands through it.
  await lines
    .locator('.view-line')
    .filter({ hasText: loaded })
    .click({ position: { x: 4, y: 4 }, force: true })
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(text)
  await expect(lines).toContainText(text)
}

async function saveAndExpectOnDisk(page: Page, filePath: string, text: string): Promise<void> {
  await page.keyboard.press('ControlOrMeta+S')
  await expect.poll(() => readFileSync(filePath, 'utf8'), { timeout: 15_000 }).toContain(text)
  await expect(page.getByText('Failed to save the file')).toHaveCount(0)
  await expect(page.getByText(/Could not format/)).toHaveCount(0)
}

async function closeActiveTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    const state = window.__store!.getState()
    if (state.activeFileId) {
      state.closeFile(state.activeFileId)
    }
  })
}

function editTab(page: Page): Locator {
  return page.locator('.monaco-editor:visible').first()
}

async function selectRepo(page: Page, relativePath: string, label: string): Promise<void> {
  const repoRow = page.locator(
    `[data-testid="folder-repo-row"][data-relative-path="${relativePath}"]`
  )
  await repoRow.getByText(label, { exact: true }).click({ timeout: 60_000 })
  await expect(repoRow).toHaveAttribute('aria-current', 'true')
}

async function openFileFromRow(
  page: Page,
  area: 'staged' | 'unstaged',
  name: string
): Promise<void> {
  const row = entry(page, area, name)
  await row.hover({ timeout: 60_000 })
  await row.getByRole('button', { name: 'Open File' }).click()
}

/** Edits and saves the folder root's and the nested repository's files from every Source Control entry. */
async function saveFromSourceControl(
  page: Page,
  { folder, nested }: { folder: string; nested: string }
): Promise<void> {
  for (const [prefix, repo, relativePath, label] of [
    ['nested', nested, 'nested-repo', 'nested-repo'],
    ['root', folder, '.', 'folder']
  ] as const) {
    await selectRepo(page, relativePath, label)
    const unstagedName = `${prefix}-unstaged.txt`
    const unstagedPath = path.join(repo, unstagedName)

    // Clicking a change opens its diff, whose modified side writes the working file.
    const diffMark = `${prefix} diff save`
    await entry(page, 'unstaged', unstagedName).click({ timeout: 60_000 })
    await appendLine(
      page,
      page.locator('.modified-in-monaco-diff-editor'),
      `${prefix} unstaged edited`,
      diffMark
    )
    await saveAndExpectOnDisk(page, unstagedPath, diffMark)
    await closeActiveTab(page)

    // The row's Open File opens the working file in an edit tab.
    for (const area of ['unstaged', 'staged'] as const) {
      const name = `${prefix}-${area}.txt`
      const mark = `${prefix} ${area} open-file save`
      await openFileFromRow(page, area, name)
      await appendLine(page, editTab(page), `${prefix} ${area} edited`, mark)
      await saveAndExpectOnDisk(page, path.join(repo, name), mark)
      await closeActiveTab(page)
    }

    // A commit diff's Open File shows today's working file, not the commit snapshot.
    await showScmView(page, 'commits')
    const commits = page.getByTestId('scm-commits-view')
    await commits
      .getByTestId('scm-commit-row')
      .filter({ hasText: `${prefix} initial` })
      .getByRole('button', { name: `${prefix} initial` })
      .first()
      .click()
    await commits.getByTestId('git-history-commit-file').filter({ hasText: unstagedName }).click()
    await expect(page.locator('.monaco-diff-editor')).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Open file', exact: true }).click()
    const commitMark = `${prefix} commit open-file save`
    await appendLine(page, editTab(page), diffMark, commitMark)
    await expect(editTab(page).locator('.view-lines')).not.toContainText(`${prefix} unstaged base`)
    await saveAndExpectOnDisk(page, unstagedPath, commitMark)
    await closeActiveTab(page)
    await closeActiveTab(page)
  }
}

test('Source Control tabs of folder root and nested repositories save edits to disk', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan plus eight editor tabs and real writes need several Electron round-trips.
  test.setTimeout(300_000)
  const paths = createFolderFixture('orca-scm-edit-save-')
  registerPostElectronShutdownCleanup(async () =>
    rmSync(paths.fixture, { recursive: true, force: true })
  )
  await openFolder(orcaPage, paths.folder, null)
  await saveFromSourceControl(orcaPage, paths)
})

test('a nested repository file opened from Source Control and Explorer shares one edit tab that renames on disk', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan, Explorer expansion and a rename through the editor need several round-trips.
  test.setTimeout(180_000)
  const paths = createFolderFixture('orca-scm-edit-tab-')
  registerPostElectronShutdownCleanup(async () =>
    rmSync(paths.fixture, { recursive: true, force: true })
  )
  await openFolder(orcaPage, paths.folder, null)
  await selectRepo(orcaPage, 'nested-repo', 'nested-repo')
  const filePath = path.join(paths.nested, 'nested-unstaged.txt')
  await openFileFromRow(orcaPage, 'unstaged', 'nested-unstaged.txt')
  await appendLine(orcaPage, editTab(orcaPage), 'nested unstaged edited', 'shared tab save')
  await saveAndExpectOnDisk(orcaPage, filePath, 'shared tab save')

  await orcaPage.evaluate(() => window.__store!.getState().setRightSidebarTab('explorer'))
  const explorer = orcaPage.locator('[data-orca-explorer-shell]')
  const explorerRow = (name: string): Locator =>
    explorer.locator('[data-file-explorer-row]').filter({ hasText: name })
  await expect(explorerRow('nested-repo')).toBeVisible({ timeout: 60_000 })
  const fileRow = explorerRow('nested-unstaged.txt')
  // Explorer may already have revealed the active file; expand the repo folder only if not.
  const revealed = await fileRow.waitFor({ state: 'visible', timeout: 5_000 }).then(
    () => true,
    () => false
  )
  if (!revealed) {
    await explorerRow('nested-repo').click()
  }
  await fileRow.click({ timeout: 30_000 })
  const editTabs = (): Promise<number> =>
    orcaPage.evaluate(
      (filePath) =>
        window
          .__store!.getState()
          .openFiles.filter((file) => file.filePath === filePath && file.mode === 'edit').length,
      filePath
    )
  await expect.poll(editTabs).toBe(1)

  await orcaPage.locator('.editor-header-path:visible').click({ button: 'right' })
  await orcaPage.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  const renameInput = orcaPage.locator('[data-editor-header-rename-input="true"]')
  await renameInput.fill('nested-renamed.txt')
  await renameInput.press('Enter')
  const renamedPath = path.join(paths.nested, 'nested-renamed.txt')
  await expect.poll(() => existsSync(renamedPath), { timeout: 15_000 }).toBe(true)
  expect(existsSync(filePath)).toBe(false)
  expect(readFileSync(renamedPath, 'utf8')).toContain('shared tab save')
})

test('saving from diff or edit tab refreshes the other clean peer tab for the same file', async ({
  orcaPage,
  registerPostElectronShutdownCleanup
}) => {
  // Why: folder scan, a diff tab and an edit tab, and saves from both sides need several round-trips.
  test.setTimeout(180_000)
  const paths = createFolderFixture('orca-scm-peer-refresh-')
  registerPostElectronShutdownCleanup(async () =>
    rmSync(paths.fixture, { recursive: true, force: true })
  )
  await openFolder(orcaPage, paths.folder, null)
  await selectRepo(orcaPage, 'nested-repo', 'nested-repo')
  const filePath = path.join(paths.nested, 'nested-unstaged.txt')
  await openFileFromRow(orcaPage, 'unstaged', 'nested-unstaged.txt')
  await expect(editTab(orcaPage).locator('.view-lines')).toContainText('nested unstaged edited', {
    timeout: 30_000
  })
  await entry(orcaPage, 'unstaged', 'nested-unstaged.txt').click({ timeout: 60_000 })
  const diffEditor = orcaPage.locator('.modified-in-monaco-diff-editor')
  await appendLine(orcaPage, diffEditor, 'nested unstaged edited', ' from-diff')
  await saveAndExpectOnDisk(orcaPage, filePath, 'from-diff')
  await orcaPage.getByRole('button', { name: 'nested-unstaged.txt Close tab', exact: true }).click()
  await expect(diffEditor).toHaveCount(0, { timeout: 15_000 })
  await expect(editTab(orcaPage).locator('.view-lines')).toContainText('from-diff', {
    timeout: 15_000
  })
  await appendLine(orcaPage, editTab(orcaPage), 'from-diff', ' from-edit')
  await saveAndExpectOnDisk(orcaPage, filePath, 'from-edit')
  await orcaPage
    .getByRole('button', { name: 'nested-unstaged.txt (diff) Close tab', exact: true })
    .click()
  await expect(diffEditor.locator('.view-lines:not(.line-delete)')).toContainText('from-edit', {
    timeout: 15_000
  })
})

test('Explorer edits both files of a paired folder comparison without sharing Git diff drafts', async (// oxlint-disable-next-line no-empty-pattern -- this test owns its topology launch.
{}, testInfo) => {
  // Why: launch a headless server and pair a separate client before reading and saving through the runtime.
  test.setTimeout(420_000)
  const paths = createFolderFixture('orca-explorer-compare-runtime-')
  const host = await startServeHost()
  try {
    const client = await launchPairedElectronClient(host.offer, testInfo, 'explorer-compare')
    try {
      const page = client.page
      await page.setViewportSize({ width: 1150, height: 760 })
      await openFolder(page, paths.folder, client.environmentId)
      await selectRepo(page, 'nested-repo', 'nested-repo')
      await entry(page, 'unstaged', 'nested-unstaged.txt').click({ timeout: 60_000 })
      await appendLine(
        page,
        page.locator('.modified-in-monaco-diff-editor'),
        'nested unstaged edited',
        ' not a working-file draft'
      )

      await page.getByRole('button', { name: /^Explorer/ }).click()
      const row = (name: string) =>
        page.locator('[data-orca-explorer-shell] [data-file-explorer-row]').filter({
          has: page.getByText(name, { exact: true })
        })
      await row('nested-repo').click()
      await row('root-unstaged.txt').click({ modifiers: ['ControlOrMeta'] })
      await row('nested-unstaged.txt').click({ modifiers: ['ControlOrMeta'] })
      await row('nested-repo').click({ modifiers: ['ControlOrMeta'] })
      await row('root-unstaged.txt').click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Compare Selected' }).click()
      await expect(page.getByText('nested-unstaged.txt ↔ root-unstaged.txt')).toBeVisible()
      const diff = page.locator('.monaco-diff-editor:visible')
      const original = diff.locator('.original-in-monaco-diff-editor')
      const modified = diff.locator('.modified-in-monaco-diff-editor')
      await expect(original.locator('.view-lines')).toContainText('nested unstaged edited')
      await expect(original.locator('.view-lines')).not.toContainText('not a working-file draft')
      await expect(modified.locator('.view-lines')).toContainText('root unstaged edited')

      const leftPath = path.join(paths.nested, 'nested-unstaged.txt')
      const rightPath = path.join(paths.folder, 'root-unstaged.txt')
      await appendLine(page, original, 'nested unstaged edited', ' from compare left')
      await appendLine(page, modified, 'root unstaged edited', ' from compare right')
      await saveAndExpectOnDisk(page, rightPath, 'from compare right')
      expect(readFileSync(leftPath, 'utf8')).toBe('nested unstaged edited\n')
      await original.getByRole('textbox').focus()
      await saveAndExpectOnDisk(page, leftPath, 'from compare left')
      expect(readFileSync(leftPath, 'utf8')).not.toContain('not a working-file draft')

      const gitDiffTab = page
        .locator('[data-tab-id]')
        .filter({ hasText: 'nested-unstaged.txt (diff)' })
      await expect(gitDiffTab).toHaveCount(1)
      await gitDiffTab.click()
      const gitDiffModified = page.locator(
        '.monaco-diff-editor:visible .modified-in-monaco-diff-editor'
      )
      await expect(gitDiffModified.locator('.view-lines:not(.line-delete)')).toContainText(
        'not a working-file draft',
        { timeout: 15_000 }
      )
      await expect(gitDiffModified.locator('.view-lines:not(.line-delete)')).not.toContainText(
        'from compare left'
      )
    } finally {
      await client.dispose()
    }
  } finally {
    await host.dispose()
    rmSync(paths.fixture, { recursive: true, force: true })
  }
})

test('Source Control tabs of a paired runtime folder save edits through the runtime', async (// oxlint-disable-next-line no-empty-pattern -- this test owns its topology launch.
{}, testInfo) => {
  // Why: a headless server, a paired client and real writes through the runtime.
  test.setTimeout(420_000)
  const paths = createFolderFixture('orca-scm-edit-save-runtime-')
  const host = await startServeHost()
  try {
    const client = await launchPairedElectronClient(host.offer, testInfo, 'scm-edit-save')
    try {
      await openFolder(client.page, paths.folder, client.environmentId)
      await saveFromSourceControl(client.page, paths)
    } finally {
      await client.dispose()
    }
  } finally {
    await host.dispose()
    rmSync(paths.fixture, { recursive: true, force: true })
  }
})
