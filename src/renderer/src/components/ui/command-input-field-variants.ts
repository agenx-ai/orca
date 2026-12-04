import { cva } from 'class-variance-authority'

export const commandInputFieldVariants = cva(
  'flex h-10 w-full rounded-md bg-transparent py-3 text-sm text-ellipsis outline-none placeholder:text-muted-foreground placeholder:text-ellipsis disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      // `compact` matches CommandItem's `compact` rows in a small picker.
      density: { default: '', compact: 'text-xs' }
    },
    defaultVariants: { density: 'default' }
  }
)
