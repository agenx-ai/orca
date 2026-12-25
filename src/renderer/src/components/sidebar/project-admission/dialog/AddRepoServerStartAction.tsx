import type { ComponentType } from 'react'
import { Button } from '@/components/ui/button'

type AddRepoServerStartActionProps = {
  icon: ComponentType<{ className?: string }>
  title: string
  description: string
  disabled: boolean
  onClick: () => void
}

export function AddRepoServerStartAction({
  icon: Icon,
  title,
  description,
  disabled,
  onClick
}: AddRepoServerStartActionProps): React.JSX.Element {
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      className="h-32 min-w-0 flex-col gap-3 whitespace-normal border-border/80 bg-background px-3 py-4 text-center"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-5 text-foreground">{title}</span>
        <span className="mt-0.5 block text-[11px] font-normal leading-4 text-muted-foreground">
          {description}
        </span>
      </span>
    </Button>
  )
}
