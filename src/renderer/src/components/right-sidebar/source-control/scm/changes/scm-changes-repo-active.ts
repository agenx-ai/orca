/** A section runs Git work while expanded on screen, or while the pane's Scope menu targets it. */
export function isScmChangesRepoSectionActive(
  expanded: boolean,
  onScreen: boolean,
  scopeMenuOpen: boolean
): boolean {
  return (expanded && onScreen) || scopeMenuOpen
}
