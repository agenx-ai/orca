import type React from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'

/** A Repositories "…" menu item that names why it is off. */
export function ActionItem({
  icon: ItemIcon,
  label,
  reason,
  disabled,
  onSelect
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  /** Why the item is off (disconnected host, older host); null when offered. */
  reason: string | null
  disabled?: boolean
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side="left"
      render={(props) => (
        <DropdownMenuItem
          disabled={props.disabled || disabled}
          aria-label={props['aria-label']}
          onSelect={onSelect}
        >
          <ItemIcon className="size-3.5" />
          {label}
        </DropdownMenuItem>
      )}
    />
  )
}
