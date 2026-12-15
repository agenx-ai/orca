import { createContext } from 'react'

// Why: split panes and hidden worktrees keep editors mounted; a split beside the focused one is still shown.
export const EditorPanelVisibleContext = createContext(true)
