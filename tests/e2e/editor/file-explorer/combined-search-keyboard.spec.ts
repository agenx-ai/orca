import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect } from '@stablyai/playwright-test'
import { test } from './file-explorer-workspace-fixture'

test('routes combined search arrows, Enter, and Escape from the focused query', async ({
  orcaPage,
  explorerWorkspace: { root, open, shell }
}) => {
  writeFileSync(path.join(root, 'alder.txt'), 'alder file opened by name\n')
  writeFileSync(path.join(root, 'cobalt.txt'), 'name match without the searched content\n')
  writeFileSync(path.join(root, 'notes.txt'), 'cobalt appears only in this note\n')
  await open()

  const searchToggle = shell.getByRole('button', { name: 'Search files', exact: true })
  const query = shell.getByRole('combobox', { name: 'Search files' })
  const results = shell.getByRole('listbox')
  const highlighted = results.getByRole('option', { selected: true })
  const contentHit = results.getByRole('option', {
    name: 'Line 1: cobalt appears only in this note'
  })
  const { keyboard } = orcaPage

  await searchToggle.click()
  await expect(query).toBeFocused()
  await keyboard.type('alder')
  await expect(highlighted).toHaveText(/alder\.txt/)
  await keyboard.press('ArrowDown')
  await expect(highlighted).toHaveText(/Search text for "alder"/)
  await expect(query).toHaveValue('alder')
  await expect(query).toBeFocused()
  await keyboard.press('ArrowUp')
  await expect(highlighted).toHaveText(/alder\.txt/)
  await keyboard.press('Enter')
  await expect(orcaPage.locator('.monaco-editor:visible .view-lines')).toContainText(
    'alder file opened by name'
  )

  await query.click()
  await keyboard.press('ControlOrMeta+A')
  await keyboard.type('cobalt')
  await expect(highlighted).toHaveText(/cobalt\.txt/)
  await keyboard.press('Alt+ArrowUp')
  await expect(query).toHaveValue('alder')
  await expect(highlighted).toHaveText(/alder\.txt/)
  await keyboard.press('Alt+ArrowDown')
  await expect(query).toHaveValue('cobalt')
  await expect(highlighted).toHaveText(/cobalt\.txt/)
  await keyboard.press('Alt+ArrowDown')
  await expect(highlighted).toHaveText(/cobalt\.txt/)
  await expect(query).toBeFocused()

  await expect(results.getByRole('option', { name: /Search text for "cobalt"/ })).toBeVisible()
  await expect(contentHit).toHaveCount(0)
  await keyboard.press('ControlOrMeta+Enter')
  await expect(contentHit).toBeVisible()
  await expect(query).toBeFocused()

  await keyboard.press('Escape')
  await expect(query).toHaveValue('')
  await expect(query).toBeFocused()
  await expect(results).toBeHidden()
  await expect(searchToggle).toHaveAttribute('aria-expanded', 'true')
  await keyboard.press('Escape')
  await expect(query).toBeHidden()
  await expect(searchToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(searchToggle).toBeFocused()
})
