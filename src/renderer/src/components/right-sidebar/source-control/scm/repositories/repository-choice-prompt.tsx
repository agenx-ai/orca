import { useState } from 'react'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export type RepositoryChoice = { value: string; label: string }

function ChoiceField({
  label,
  options,
  onChange
}: {
  label: string
  options: readonly RepositoryChoice[]
  onChange: (value: string) => void
}): React.JSX.Element {
  const [value, setValue] = useState(options[0]?.value ?? '')
  return (
    <div className="space-y-1.5">
      <Label variant="dialog-field">{label}</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          setValue(next)
          onChange(next)
        }}
      >
        <SelectTrigger size="sm" density="compact" className="w-full" aria-label={label}>
          <SelectValue placeholder={label} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/**
 * Picks one of `options` (a branch, remote, tag or stash) in the shared confirmation dialog, the
 * first preselected; null when cancelled. A destructive prompt confirms the action on the pick too.
 */
export async function askRepositoryChoice(
  confirm: ConfirmationDialogContextValue,
  args: {
    title: string
    description?: string
    label: string
    options: readonly RepositoryChoice[]
    confirmLabel: string
    destructive?: boolean
  }
): Promise<string | null> {
  const picked = { value: args.options[0]?.value ?? '' }
  const confirmed = await confirm({
    title: args.title,
    description: args.description,
    confirmLabel: args.confirmLabel,
    confirmVariant: args.destructive ? 'destructive' : 'default',
    details: (
      <ChoiceField
        label={args.label}
        options={args.options}
        onChange={(value) => {
          picked.value = value
        }}
      />
    )
  })
  return confirmed && picked.value ? picked.value : null
}
