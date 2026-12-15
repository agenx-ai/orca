import { createContext, useContext } from 'react'
import type { ScmViewsFilesLayout } from '@/lib/source-control/scm-view/scm-views-files-layout'

// Outside the SCM Views pane (e.g. Git Graph details), commit files stay flat.
const ScmViewsFilesLayoutContext = createContext<ScmViewsFilesLayout>('list')

export const ScmViewsFilesLayoutProvider = ScmViewsFilesLayoutContext.Provider

export function useScmViewsFilesLayout(): ScmViewsFilesLayout {
  return useContext(ScmViewsFilesLayoutContext)
}
