import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

const SelectionContext = createContext<{
  nodeId: string | null
  select: (nodeId: string) => void
} | null>(null)

export function ScmViewRowSelection({
  children,
  scopeKey
}: {
  children: ReactNode
  scopeKey?: string
}): React.JSX.Element {
  const [selection, setSelection] = useState<{
    scopeKey: string | undefined
    nodeId: string | null
  }>({ scopeKey, nodeId: null })
  if (selection.scopeKey !== scopeKey) {
    setSelection({ scopeKey, nodeId: null })
  }
  const value = useMemo(
    () => ({
      nodeId: selection.scopeKey === scopeKey ? selection.nodeId : null,
      select: (nodeId: string) => setSelection({ scopeKey, nodeId })
    }),
    [scopeKey, selection]
  )
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>
}

export function useScmViewRowSelection(nodeId: string | undefined): {
  selected: boolean
  select: () => void
} {
  const selection = useContext(SelectionContext)
  return {
    selected: nodeId !== undefined && selection?.nodeId === nodeId,
    select: () => {
      if (nodeId !== undefined) {
        selection?.select(nodeId)
      }
    }
  }
}
