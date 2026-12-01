// `orca repo add --group` against the E2E runtime: create, reuse by name and id, and refuse a shared name.
import { mkdirSync, realpathSync, rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from '../../desktop/electron-fixtures/orca-app'
import { expect } from '@stablyai/playwright-test'
import { runProcess } from '@orca/process-host'

type CliRun = {
  code: number | null
  stdout: string
  stderr: string
  /** The parsed `--json` envelope, or null when stdout was not JSON. */
  json: { ok?: boolean; result?: unknown; error?: { code?: string; message?: string } } | null
}

/** Runs the bundled CLI as a separate process that finds this E2E runtime through its user-data dir. */
async function runCompiledOrcaCli(userDataDir: string, args: string[]): Promise<CliRun> {
  const result = await runProcess({
    program: process.execPath,
    args: [path.join(process.cwd(), 'out', 'cli', 'index.js'), ...args],
    env: { ...process.env, ORCA_USER_DATA_PATH: userDataDir, ORCA_DEV_CLI_INVOCATION: '1' },
    timeoutMs: 120_000,
    maxOutputBytes: 4 * 1024 * 1024
  })
  let json: CliRun['json'] = null
  try {
    json = JSON.parse(result.stdout)
  } catch {
    json = null
  }
  return { code: result.code, stdout: result.stdout, stderr: result.stderr, json }
}

type RepoRow = { id: string; projectGroupId?: string | null; projectGroupOrder?: number }

type Placed = {
  repo: RepoRow
  group: { id: string; name: string; created: boolean }
}

const GROUP_NAME = 'E2E CLI Group'

function cliResult<T>(run: CliRun): T {
  expect(run.code, run.stdout + run.stderr).toBe(0)
  expect(run.json?.ok, run.stdout + run.stderr).toBe(true)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers name the shape the command's `--json` result documents; assertions below check it.
  return run.json?.result as T
}

function placed(run: CliRun): Placed {
  return cliResult<Placed>(run)
}

const tempRoots: string[] = []

test.use({ seedTestRepo: false })

test.afterAll(() => {
  for (const root of tempRoots) {
    rmSync(root, { recursive: true, force: true })
  }
})

test('repo add --group creates, reuses, keeps order, and refuses an ambiguous group name', async ({
  electronApp,
  orcaPage: page
}) => {
  // Builds and runs the compiled CLI several times against the live runtime.
  test.setTimeout(180_000)
  const userDataDir = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  const root = realpathSync(await mkdtemp(path.join(os.tmpdir(), 'orca-e2e-repo-add-group-')))
  tempRoots.push(root)
  const folder = (name: string): string => {
    const folderPath = path.join(root, name)
    mkdirSync(folderPath)
    return folderPath
  }
  const addToGroup = (folderPath: string, group: string) =>
    runCompiledOrcaCli(userDataDir, [
      'repo',
      'add',
      '--path',
      folderPath,
      '--kind',
      'folder',
      '--group',
      group,
      '--json'
    ])
  const shown = async (repoId: string): Promise<RepoRow> =>
    cliResult<{ repo: RepoRow }>(
      await runCompiledOrcaCli(userDataDir, ['repo', 'show', '--repo', `id:${repoId}`, '--json'])
    ).repo

  const alpha = folder('alpha')
  const created = placed(await addToGroup(alpha, GROUP_NAME))
  expect(created.group).toMatchObject({ name: GROUP_NAME, created: true })
  expect(created.repo.projectGroupId).toBe(created.group.id)

  const bravo = folder('bravo')
  const second = placed(await addToGroup(bravo, GROUP_NAME))
  expect(second.group).toEqual({ ...created.group, created: false })

  // Rerunning for a project already in the group must not send it to the end of the group.
  const alphaBefore = await shown(created.repo.id)
  expect(alphaBefore.projectGroupOrder).toEqual(expect.any(Number))
  expect(placed(await addToGroup(alpha, created.group.id)).group.created).toBe(false)
  expect(await shown(created.repo.id)).toMatchObject({
    projectGroupId: created.group.id,
    projectGroupOrder: alphaBefore.projectGroupOrder
  })

  await page.evaluate(
    (name) => window.api.projectGroups.create({ name, createdFrom: 'manual' }),
    GROUP_NAME
  )
  const charlie = folder('charlie')
  const ambiguous = await addToGroup(charlie, GROUP_NAME)
  expect(ambiguous.code).not.toBe(0)
  expect(ambiguous.json?.error?.code).toBe('project_group_ambiguous')
  expect(ambiguous.json?.error?.message).toContain('Project was added to Orca but not moved')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the error data `repo add --group` documents; assertions below check it.
  const error = ambiguous.json?.error as
    | { data?: { repo: Placed['repo']; candidates: unknown[] } }
    | undefined
  const data = error?.data
  expect(data?.candidates).toHaveLength(2)
  const charlieId = data?.repo.id ?? ''
  expect((await shown(charlieId)).projectGroupId ?? null).toBeNull()

  // An ambiguous name leaves a project that is already grouped where it was.
  const bravoBefore = await shown(second.repo.id)
  const bravoAmbiguous = await addToGroup(bravo, GROUP_NAME)
  expect(bravoAmbiguous.json?.error?.code).toBe('project_group_ambiguous')
  expect(await shown(second.repo.id)).toMatchObject({
    projectGroupId: created.group.id,
    projectGroupOrder: bravoBefore.projectGroupOrder
  })

  const byId = placed(await addToGroup(charlie, created.group.id))
  expect(byId.repo.id).toBe(charlieId)
  expect(byId.group).toEqual({ ...created.group, created: false })

  const plain = await runCompiledOrcaCli(userDataDir, [
    'repo',
    'add',
    '--path',
    folder('delta'),
    '--kind',
    'folder',
    '--json'
  ])
  expect(plain.code, plain.stdout + plain.stderr).toBe(0)
  expect(plain.json?.result).not.toHaveProperty('group')
})
