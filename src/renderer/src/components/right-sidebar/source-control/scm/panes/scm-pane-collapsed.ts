import { createContext, useContext } from 'react'

export const ScmPaneCollapsedContext = createContext(false)

/** Whether the enclosing ScmPaneStack pane is collapsed; its body stays mounted but hidden. */
export function useScmPaneCollapsed(): boolean {
  return useContext(ScmPaneCollapsedContext)
}
