import { expect, type Locator, type Page } from '@stablyai/playwright-test'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import { getPtyExecutionHost } from '../../../../src/shared/terminal/pty/lifecycle/terminal-execution-host'
import { quotePosixShell } from '../../../../src/shared/shell/launch/shell-argument-quoting'
import { waitForActivePanePtyId } from '../../terminal/input/terminal'
import { openSidebarProjectMenu } from '../sidebar/sidebar-project-dialog'

const TIMEOUT = 45_000
const PROJECT_HEADER = '[data-repo-header-id]'

export function workspace(page: Page, directory: string): Locator {
  return page
    .getByRole('option')
    .and(page.locator(`[data-worktree-id$=${JSON.stringify(`::${directory}`)}]`))
}

export async function openDirectoryProjectDialog(
  page: Page,
  directory: string,
  host: string,
  parentToExpand?: string
) {
  const explorer = page.locator('[data-orca-explorer-shell]')
  if (!(await explorer.isVisible())) {
    await page.getByRole('button', { name: /^Explorer/ }).click()
  }
  const row = (name: string) =>
    explorer.locator('[data-file-explorer-row]').filter({
      has: page.getByText(name, { exact: true })
    })
  if (parentToExpand) {
    await row(path.basename(parentToExpand)).click()
  }
  await row(path.basename(directory)).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add as Project...' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Project from Folder' })
  await expect(dialog.getByLabel('Host path')).toHaveValue(directory)
  await expect(dialog.getByText(host, { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Browse host filesystem' })).toHaveCount(0)
  await expect(page.locator('[role="dialog"]:visible')).toHaveCount(1)
  return dialog
}

export async function openServerPath(page: Page, host: string) {
  await openSidebarProjectMenu(page)
  const hostMenu = page.getByRole('menuitem', { name: /^Project host:/ })
  await expect(hostMenu).toBeVisible()
  if ((await hostMenu.getAttribute('aria-label')) !== `Project host: ${host}`) {
    await hostMenu.press('ArrowRight')
    await page
      .getByRole('menuitem')
      .filter({ has: page.getByText(host, { exact: true }) })
      .click()
  }
  await expect(hostMenu).toHaveAttribute('aria-label', `Project host: ${host}`)
  await page.getByRole('menuitem', { name: /^Browse folder/ }).click()
  return openPathAfterClosingBrowser(page)
}

export async function openPathAfterClosingBrowser(page: Page) {
  await page
    .getByRole('dialog', { name: 'Browse host filesystem' })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click()
  const enterPath = page.getByRole('dialog').getByRole('button', { name: 'Enter host path' })
  const dialog = page.getByRole('dialog', { name: 'Open host project' })
  await expect(dialog.getByLabel('Host path').or(enterPath)).toBeVisible({ timeout: TIMEOUT })
  if (await enterPath.isVisible()) {
    await enterPath.click()
  }
  await expect(dialog.getByLabel('Host path')).toBeVisible()
  return dialog
}

export function groupControl(dialog: Locator): Locator {
  return dialog.getByRole('combobox', { name: 'Project Group' })
}

export async function chooseGroup(page: Page, dialog: Locator, group: string, names?: string[]) {
  const control = groupControl(dialog)
  await expect(control).toHaveAttribute('aria-busy', 'false', { timeout: TIMEOUT })
  await expect(control).toHaveText('No group')
  await control.press('Enter')
  const options = page.getByRole('listbox').getByRole('option')
  if (names) {
    await expect(options).toHaveCount(names.length + 1)
    for (const name of ['No group', ...names]) {
      await expect(options.and(page.getByRole('option', { name, exact: true }))).toBeVisible()
    }
  }
  await page.getByRole('option', { name: group, exact: true }).click()
  await expect(control).toHaveText(group)
}

export async function submitAndCheckCompletedPlacement(
  page: Page,
  submit: Locator,
  directory: string,
  bucket: string
) {
  const name = path.basename(directory)
  const header = page.locator(PROJECT_HEADER).filter({ has: page.getByText(name, { exact: true }) })
  await expect(header).toHaveCount(0)
  // Check at the first completion signal, not when the project row first renders or eventually moves.
  const probe = await submit.evaluateHandle(
    (button, { selector, name, directory }) => {
      const dialog = button.closest('[role="dialog"]')!
      const result: { bucket?: string | null } = {}
      const observer = new MutationObserver(() => {
        const activeWorkspace = Array.from(
          document.querySelectorAll('[role="option"][aria-current="page"][data-worktree-id]')
        ).some((row) => row.getAttribute('data-worktree-id')?.endsWith(`::${directory}`))
        if (
          !activeWorkspace &&
          dialog.isConnected &&
          dialog.getAttribute('data-state') !== 'closed'
        ) {
          return
        }
        const header = Array.from(document.querySelectorAll(selector)).find((row) =>
          Array.from(row.querySelectorAll('div')).some((label) => label.textContent === name)
        )
        result.bucket = header?.getAttribute('data-repo-header-bucket') ?? null
        observer.disconnect()
      })
      observer.observe(document.body, { childList: true, attributes: true, subtree: true })
      return { result, observer }
    },
    { selector: PROJECT_HEADER, name, directory }
  )
  try {
    await submit.click()
    const readBucket = () => probe.evaluate(({ result }) => result.bucket)
    await expect.poll(readBucket, { timeout: TIMEOUT }).not.toBeUndefined()
    expect.soft(await readBucket(), `${name}: sidebar placement when add completed`).toBe(bucket)
    await expect(header).toHaveAttribute('data-repo-header-bucket', bucket)
  } finally {
    await probe.evaluate(({ observer }) => observer.disconnect())
    await probe.dispose()
  }
  await waitForFirstTerminalFocus(page)
}

/** A new terminal takes focus again two frames after it opens, dismissing any menu opened by then. */
async function waitForFirstTerminalFocus(page: Page) {
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1, { timeout: TIMEOUT })
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
}

export async function expectFirstTerminalCwd(
  page: Page,
  directory: string,
  marker: string,
  environmentId: string | null
) {
  const ptyId = await waitForActivePanePtyId(page, TIMEOUT)
  expect(getPtyExecutionHost(ptyId)).toBe(
    environmentId ? toRuntimeExecutionHostId(environmentId) : null
  )
  if (!environmentId) {
    await expect
      .poll(() => page.evaluate(() => window.api.pty.listSessions({ connectionId: null })))
      .toContainEqual(expect.objectContaining({ id: ptyId }))
  }
  await expect(page.locator('.xterm:visible')).toHaveCount(1)
  await page.locator('.xterm:visible').click()
  await page.keyboard.type(`pwd -P > ${quotePosixShell(marker)}`)
  await page.keyboard.press('Enter')
  const readCwd = () => (existsSync(marker) ? readFileSync(marker, 'utf8').trim() : '')
  await expect
    .poll(readCwd, { timeout: TIMEOUT, message: 'The first PTY did not report cwd' })
    .not.toBe('')
  expect
    .soft(
      readCwd(),
      'The automatically opened terminal should start in the selected Git subdirectory'
    )
    .toBe(realpathSync(directory))
}
