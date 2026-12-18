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

const viewsHeader = (page: Page) =>
  page.locator('[data-scm-pane-id="views"] [data-scm-pane-header]')

/**
 * Hovers the views pane, whose header actions (icon strip, view buttons, Refresh, "…") take no
 * room until the pane is hovered or focused, as VS Code's view titles do.
 */
export async function revealViewsHeader(page: Page): Promise<void> {
  const header = viewsHeader(page)
  const actions = header.locator('[data-scm-pane-actions]')
  // Folded actions stay in the layout at zero width, so visibility alone does not prove the reveal.
  const actionsWidth = async () => (await actions.boundingBox())?.width ?? 0
  await header.hover()
  if ((await actionsWidth()) === 0) {
    // Tailwind's hover variants need `(hover: hover)`, which a pointerless session (Windows over SSH)
    // does not report; focus inside the actions reveals them as well.
    await actions.locator('button, [tabindex]:not([tabindex="-1"])').first().focus()
  }
  await expect.poll(actionsWidth).toBeGreaterThan(0)
}

/** Switches the views pane to `view`: its icon, or the "…" menu when the icon does not fit. */
export async function showScmView(page: Page, view: string): Promise<void> {
  const strip = page.getByTestId('scm-views-icon-strip')
  await expect(strip).toBeAttached({ timeout: 60_000 })
  if ((await strip.getAttribute('data-current-view')) !== view) {
    await revealViewsHeader(page)
    const icon = strip.locator(`[data-scm-view-icon="${view}"]`)
    if ((await icon.count()) > 0) {
      await icon.click()
    } else {
      await viewsHeader(page).getByRole('button', { name: 'More actions' }).click()
      await page.locator(`[data-scm-view-menu-item="${view}"]`).click()
    }
  }
  await expect(strip).toHaveAttribute('data-current-view', view)
}
