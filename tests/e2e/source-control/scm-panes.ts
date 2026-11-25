import { expect, type Page } from '@stablyai/playwright-test'

/**
 * Shows the Repositories pane, which a workspace with a single repository hides by default
 * (VS Code's `scm.alwaysShowRepositories` off). Waits for a repository in Changes first: until
 * the scan publishes one, the pane stays visible to show the scan state.
 */
export async function showRepositoriesPane(page: Page): Promise<void> {
  await expect(page.locator('[data-scm-changes-repo]').first()).toBeAttached({ timeout: 60_000 })
  const changesHeader = page.locator('[data-scm-pane-id="changes"] [data-scm-pane-header]')
  const repositories = page.locator('[data-scm-pane-id="repositories"]')
  if ((await repositories.count()) > 0) {
    return
  }
  await changesHeader.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Repositories' }).click()
  await expect(repositories).toBeVisible()
}
