import { createContext, useContext, useEffect } from 'react'

const ScmViewDescriptionContext = createContext<((description: string | null) => void) | null>(null)

/** Receives the current view's pane-title description (VS Code's view description). */
export const ScmViewDescriptionProvider = ScmViewDescriptionContext.Provider

/** Shows `description` after the views pane title while the calling view is mounted. */
export function useScmViewDescription(description: string | null): void {
  const publish = useContext(ScmViewDescriptionContext)
  useEffect(() => {
    publish?.(description)
  }, [publish, description])
  useEffect(() => () => publish?.(null), [publish])
}
