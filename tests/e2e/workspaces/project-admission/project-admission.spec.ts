import { expect, type Locator, type Page } from '@stablyai/playwright-test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { getLocalExecutionHostLabel } from '../../../../src/shared/execution-host/execution-host'
import type { ProjectGroup } from '../../../../src/shared/project/groups/project-group-types'
import { resolveElectronExecutable } from '../../desktop/daemon-lifecycle/daemon-generation-runtime-fixture'
import { getE2ECompletedOnboardingProfile } from '../../desktop/electron-fixtures/e2e-completed-onboarding-profile'
import { getOrcaElectronLaunchArgs } from '../../desktop/electron-fixtures/electron-launch-args'
import { cleanupE2EDaemons } from '../../desktop/electron-fixtures/electron-process-shutdown'
import { test as desktopTest } from '../../desktop/electron-fixtures/orca-app'
import { readPersistedProfileState } from '../../desktop/electron-fixtures/persisted-profile-state'
import {
  isolatedServeProfile,
  spawnUntilReady
} from '../../remote/paired-runtime/client-hosts/orca-serve-cli-host'
import { selectPairedRuntimeEnvironment } from '../../remote/paired-runtime/client-hosts/paired-client-runtime-environment'
import {
  chooseGroup,
  expectFirstTerminalCwd,
  groupControl,
  openDirectoryProjectDialog,
  openPathAfterClosingBrowser,
  openServerPath,
  submitAndCheckCompletedPlacement,
  workspace
} from './project-admission-ui'

const SHARED_NAME = 'Shared group'
const SHARED_ID = 'project-admission-colliding-id'
const ALPHA = 'Admission Alpha'
const BETA = 'Admission Beta'
const ALPHA_GROUP = 'Alpha group'
const BETA_GROUP = 'Beta group'

function initRepo(root: string, directory: string): void {
  mkdirSync(directory, { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-C', directory, '-c', 'user.name=Orca E2E', '-c', 'user.email=orca@test.local', ...args],
      {
        env: { ...process.env, GIT_CEILING_DIRECTORIES: root },
        stdio: 'pipe'
      }
    )
  git('init', '-b', 'main')
  git('commit', '--allow-empty', '-m', 'Initial commit')
}

const test = desktopTest.extend<{ admissionRoot: string }>({
  admissionRoot: async ({ registerPostElectronShutdownCleanup }, provideFixture) => {
    const parent = path.join(process.cwd(), '.tmp', 'git-probes')
    mkdirSync(parent, { recursive: true })
    const root = realpathSync(mkdtempSync(path.join(parent, 'project-admission-')))
    // Git's ceiling does not stop Orca's fallback marker scan from finding the enclosing Orca checkout.
    writeFileSync(path.join(root, '.git'), 'gitdir: missing-fixture-git-dir\n')
    registerPostElectronShutdownCleanup(async () => {
      rmSync(root, { recursive: true, force: true })
    })
    await provideFixture(root)
  },
  seededRepoPath: async ({ admissionRoot }, provideFixture) => {
    const localRoot = path.join(admissionRoot, 'local-root')
    initRepo(admissionRoot, localRoot)
    initRepo(admissionRoot, path.join(localRoot, 'local-git'))
    mkdirSync(path.join(localRoot, 'local-git', 'terminal-subdir'))
    mkdirSync(path.join(localRoot, 'local-folder'))
    await provideFixture(localRoot)
  }
})

test.use({ minimumSeededWorktreeCount: 1 })
test.skip(process.platform === 'win32', 'The first-terminal probe uses POSIX pwd.')

async function createLocalGroups(page: Page) {
  return page.evaluate(async (sharedName) => {
    const group = await window.api.projectGroups.create({
      name: 'Local group',
      createdFrom: 'manual'
    })
    await window.api.projectGroups.create({ name: sharedName, createdFrom: 'manual' })
    return group.id
  }, SHARED_NAME)
}

async function startProjectHost(root: string, name: string, groupName: string) {
  const userDataDir = path.join(root, name)
  mkdirSync(userDataDir)
  const { env } = isolatedServeProfile(userDataDir, {
    NODE_ENV: 'development',
    GIT_CEILING_DIRECTORIES: root,
    ORCA_E2E_ENFORCE_SINGLE_INSTANCE_LOCK: '1',
    ORCA_E2E_HEADLESS: '1'
  })
  const projectGroups: ProjectGroup[] = [groupName, SHARED_NAME].map((group, i) => ({
    id: i === 0 ? SHARED_ID : `${name.toLowerCase().replaceAll(' ', '-')}-shared`,
    name: group,
    parentPath: null,
    parentGroupId: null,
    createdFrom: 'manual',
    tabOrder: i,
    isCollapsed: false,
    color: null,
    createdAt: 1,
    updatedAt: 1
  }))
  writeFileSync(
    path.join(userDataDir, 'orca-data.json'),
    JSON.stringify({
      ...getE2ECompletedOnboardingProfile(),
      projectGroups
    })
  )
  try {
    const host = await spawnUntilReady({
      label: name,
      program: resolveElectronExecutable(process.cwd()),
      args: [
        ...getOrcaElectronLaunchArgs(path.join(process.cwd(), 'out', 'main', 'index.js'), false),
        '--serve',
        '--serve-json',
        '--serve-port',
        '0',
        '--serve-pairing-address',
        '127.0.0.1'
      ],
      env,
      timeoutMs: 90_000,
      parseReady: (stdout) => /"url"\s*:\s*"(orca:\/\/[^"]+)"/.exec(stdout)?.[1] ?? null
    })
    return {
      name,
      userDataDir,
      pairingUrl: host.ready,
      dispose: async () => {
        try {
          await host.stop()
        } finally {
          await cleanupE2EDaemons(userDataDir)
        }
      }
    }
  } catch (error) {
    await cleanupE2EDaemons(userDataDir)
    throw error
  }
}

async function selectFormHost(page: Page, dialog: Locator, host: string) {
  await dialog.getByRole('combobox', { name: 'Host', exact: true }).click()
  await page
    .getByRole('option')
    .filter({ has: page.getByText(host, { exact: true }) })
    .click()
  await page
    .getByRole('dialog', { name: 'Add a project' })
    .getByRole('button', { name: /^Browse folder/ })
    .click()
  return openPathAfterClosingBrowser(page)
}

async function readCatalog(
  page: Page,
  selector: string,
  method: 'repo.list' | 'projectGroup.list'
) {
  return page.evaluate(
    async ({ selector, method }) => {
      const response = await window.api.runtimeEnvironments.call({
        selector,
        method,
        ...(method === 'repo.list' ? { params: {} } : {})
      })
      if (!response.ok) {
        throw new Error(response.error.message)
      }
      return response.result
    },
    { selector, method }
  )
}

test('Explorer directory admission prefills the local path and preserves the first terminal cwd', async ({
  orcaPage: page,
  electronApp,
  admissionRoot,
  seededRepoPath
}) => {
  // Exercises local git and folder project admission dialogs, first terminal cwd verification, and profile persistence.
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1440, height: 960 })
  const group = await createLocalGroups(page)
  const git = path.join(seededRepoPath, 'local-git')
  const subdir = path.join(git, 'terminal-subdir')
  const local = getLocalExecutionHostLabel(process.platform)
  const dialog = await openDirectoryProjectDialog(page, subdir, local, git)
  await chooseGroup(page, dialog, 'Local group', ['Local group', SHARED_NAME])
  await submitAndCheckCompletedPlacement(
    page,
    dialog.getByRole('button', { name: 'Add Git Project' }),
    git,
    `group:${group}`
  )
  await expect(workspace(page, git)).toHaveAttribute('aria-current', 'page')
  const userDataDir = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  await expectFirstTerminalCwd(page, subdir, path.join(admissionRoot, 'local-cwd.txt'), null)

  await workspace(page, seededRepoPath).click()
  const folder = path.join(seededRepoPath, 'local-folder')
  const folderDialog = await openDirectoryProjectDialog(page, folder, local)
  await expect(groupControl(folderDialog)).toHaveText('No group')
  await submitAndCheckCompletedPlacement(
    page,
    folderDialog.getByRole('button', { name: 'Open as Folder' }),
    folder,
    'ungrouped'
  )
  await expect(workspace(page, folder)).toHaveAttribute('aria-current', 'page')
  await expect(folderDialog).toBeHidden()
  await expect
    .poll(() => readPersistedProfileState(userDataDir).repos)
    .toEqual(
      expect.arrayContaining([expect.objectContaining({ path: git, projectGroupId: group })])
    )
})

test('Server path admission isolates host groups, opens grouped projects, and imports only checked repositories', async ({
  orcaPage: page,
  admissionRoot,
  seededRepoPath
}) => {
  // Boots and pairs two serve-mode project hosts and runs multiple admission, terminal cwd, and repository import flows.
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1440, height: 960 })
  await createLocalGroups(page)
  const alpha = await startProjectHost(admissionRoot, ALPHA, ALPHA_GROUP)
  try {
    const beta = await startProjectHost(admissionRoot, BETA, BETA_GROUP)
    try {
      const alphaId = await selectPairedRuntimeEnvironment(page, {
        name: alpha.name,
        pairingUrl: alpha.pairingUrl,
        reusedProfile: false
      })
      const betaId = await selectPairedRuntimeEnvironment(page, {
        name: beta.name,
        pairingUrl: beta.pairingUrl,
        reusedProfile: false
      })
      expect(alphaId).not.toBe(betaId)
      const localDialog = await openDirectoryProjectDialog(
        page,
        path.join(seededRepoPath, 'local-folder'),
        getLocalExecutionHostLabel(process.platform)
      )
      await chooseGroup(page, localDialog, 'Local group', ['Local group', SHARED_NAME])
      await page.keyboard.press('Escape')
      await expect(localDialog).toBeHidden()

      const manualGit = path.join(admissionRoot, 'server-git')
      const folder = path.join(admissionRoot, 'server-folder')
      const git = path.join(folder, 'paired-git')
      const subdir = path.join(git, 'terminal-subdir')
      const scan = path.join(admissionRoot, 'scan-root')
      const selected = path.join(scan, 'include-git')
      const skipped = path.join(scan, 'skip-git')
      for (const directory of [manualGit, git, selected, skipped]) {
        initRepo(admissionRoot, directory)
      }
      mkdirSync(subdir)

      let dialog = await openServerPath(page, ALPHA)
      await chooseGroup(page, dialog, ALPHA_GROUP, [ALPHA_GROUP, SHARED_NAME])
      dialog = await selectFormHost(page, dialog, BETA)
      await chooseGroup(page, dialog, BETA_GROUP, [BETA_GROUP, SHARED_NAME])
      dialog = await selectFormHost(page, dialog, ALPHA)
      await chooseGroup(page, dialog, ALPHA_GROUP, [ALPHA_GROUP, SHARED_NAME])
      await dialog.getByLabel('Host path').fill(manualGit)
      await submitAndCheckCompletedPlacement(
        page,
        dialog.getByRole('button', { name: 'Add Git Project' }),
        manualGit,
        `group:${SHARED_ID}`
      )
      await expect(workspace(page, manualGit)).toHaveAttribute('aria-current', 'page')

      dialog = await openServerPath(page, ALPHA)
      await dialog.getByLabel('Host path').fill(folder)
      await chooseGroup(page, dialog, ALPHA_GROUP)
      await submitAndCheckCompletedPlacement(
        page,
        dialog.getByRole('button', { name: 'Open as Folder' }),
        folder,
        `group:${SHARED_ID}`
      )
      await expect(workspace(page, folder)).toHaveAttribute('aria-current', 'page')
      await expect(dialog).toBeHidden()

      // Keep Alpha's Explorer open while the application preference points to Beta.
      expect(
        await page.evaluate(
          (id) => window.__store!.getState().setActiveRuntimeEnvironmentPreference(id),
          betaId
        )
      ).toBe(true)
      await expect(workspace(page, folder)).toHaveAttribute('aria-current', 'page')
      const pairedDialog = await openDirectoryProjectDialog(page, subdir, ALPHA, git)
      await chooseGroup(page, pairedDialog, ALPHA_GROUP, [ALPHA_GROUP, SHARED_NAME])
      await submitAndCheckCompletedPlacement(
        page,
        pairedDialog.getByRole('button', { name: 'Add Git Project' }),
        git,
        `group:${SHARED_ID}`
      )
      await expect(workspace(page, git)).toHaveAttribute('aria-current', 'page')
      await expectFirstTerminalCwd(
        page,
        subdir,
        path.join(admissionRoot, 'paired-cwd.txt'),
        alphaId
      )

      const ungrouped = path.join(admissionRoot, 'server-folder-no-group')
      mkdirSync(ungrouped)
      dialog = await openServerPath(page, ALPHA)
      await expect(groupControl(dialog)).toHaveText('No group')
      await dialog.getByLabel('Host path').fill(ungrouped)
      await submitAndCheckCompletedPlacement(
        page,
        dialog.getByRole('button', { name: 'Open as Folder' }),
        ungrouped,
        'ungrouped'
      )
      await expect(workspace(page, ungrouped)).toHaveAttribute('aria-current', 'page')
      await expect(dialog).toBeHidden()

      const groupsBefore = await readCatalog(page, alphaId, 'projectGroup.list')
      dialog = await openServerPath(page, ALPHA)
      await chooseGroup(page, dialog, ALPHA_GROUP)
      await dialog.getByLabel('Host path').fill(scan)
      await dialog.getByRole('button', { name: 'Add Git Project' }).click()
      const review = page.getByRole('dialog', { name: 'Import repositories from folder' })
      const include = review.getByRole('checkbox', { name: path.basename(selected), exact: true })
      const exclude = review.getByRole('checkbox', { name: path.basename(skipped), exact: true })
      await expect(include).toBeChecked()
      await expect(exclude).toBeChecked()
      await exclude.uncheck()
      await expect(review.getByText(`Project group: ${ALPHA_GROUP}`)).toBeVisible()
      await submitAndCheckCompletedPlacement(
        page,
        review.getByRole('button', { name: 'Import into group' }),
        selected,
        `group:${SHARED_ID}`
      )
      await expect(review).toBeHidden()
      expect(await readCatalog(page, alphaId, 'projectGroup.list')).toEqual(groupsBefore)
      const catalog = await readCatalog(page, alphaId, 'repo.list')
      expect(catalog).toMatchObject({
        repos: expect.arrayContaining(
          [manualGit, folder, git, selected].map((projectPath) =>
            expect.objectContaining({ path: projectPath, projectGroupId: SHARED_ID })
          )
        )
      })
      expect(catalog).not.toMatchObject({
        repos: expect.arrayContaining([expect.objectContaining({ path: skipped })])
      })
      expect(await readCatalog(page, betaId, 'repo.list')).toMatchObject({ repos: [] })
      await expect
        .poll(() => readPersistedProfileState(alpha.userDataDir).repos)
        .toEqual(
          expect.arrayContaining(
            [manualGit, folder, git, selected].map((projectPath) =>
              expect.objectContaining({ path: projectPath, projectGroupId: SHARED_ID })
            )
          )
        )
    } finally {
      await beta.dispose()
    }
  } finally {
    await alpha.dispose()
  }
})
