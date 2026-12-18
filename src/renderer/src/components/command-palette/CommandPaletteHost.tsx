import { lazy, Suspense, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'

const CommandPalette = lazy(() => import('./CommandPalette'))

/** Loads the palette on first open and keeps it mounted so its close can finish. */
export function CommandPaletteHost(): React.JSX.Element | null {
  const open = useAppStoreKey('activeModal', (activeModal) => activeModal === 'command-palette')
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) {
    setMounted(true)
  }
  return mounted ? (
    <Suspense fallback={null}>
      <CommandPalette />
    </Suspense>
  ) : null
}
