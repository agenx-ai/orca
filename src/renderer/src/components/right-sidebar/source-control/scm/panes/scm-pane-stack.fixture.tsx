import { Archive, Check, GitBranch, GitCommitHorizontal, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { defineFixture } from '../../../../../component-fixtures/component-fixture'
import { scmLockedBodyPx } from './scm-pane-layout'
import { ScmPaneStack, type ScmPaneSpec } from './scm-pane-stack'

const STACK_HEIGHT = 480

function Rows({ prefix, count }: { prefix: string; count: number }): React.JSX.Element {
  return (
    <div className="flex flex-col">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex h-5.5 items-center px-5 text-[13px] hover:bg-accent">
          {prefix} {index + 1}
        </div>
      ))}
    </div>
  )
}

function IconAction({ label, icon: Icon }: { label: string; icon: typeof Check }) {
  return (
    <Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={label}>
      <Icon className="size-3.5" />
    </Button>
  )
}

function panes(lockRepositories: boolean): ScmPaneSpec[] {
  return [
    {
      id: 'repositories',
      title: 'Repositories',
      lockedBodyPx: lockRepositories ? scmLockedBodyPx(3, 10) : null,
      menu: <DropdownMenuItem>Sort by name</DropdownMenuItem>,
      children: <Rows prefix="repo" count={3} />
    },
    {
      id: 'changes',
      title: 'Changes',
      actions: (
        <>
          <IconAction label="Commit" icon={Check} />
          <IconAction label="Refresh" icon={RefreshCw} />
        </>
      ),
      menu: <DropdownMenuItem>View as tree</DropdownMenuItem>,
      children: <Rows prefix="file.ts" count={30} />
    },
    {
      id: 'views',
      title: 'Commits',
      persistentActions: (
        <>
          <IconAction label="Commits" icon={GitCommitHorizontal} />
          <IconAction label="Branches" icon={GitBranch} />
          <IconAction label="Stashes" icon={Archive} />
        </>
      ),
      actions: <IconAction label="Refresh" icon={RefreshCw} />,
      children: <Rows prefix="commit" count={30} />
    }
  ]
}

function Stack({
  layoutKey,
  lockRepositories = false,
  height = STACK_HEIGHT
}: {
  layoutKey: string
  lockRepositories?: boolean
  height?: number
}): React.JSX.Element {
  return (
    <div className="bg-background text-foreground" style={{ height }}>
      <ScmPaneStack layoutKey={layoutKey} panes={panes(lockRepositories)} />
    </div>
  )
}

function resetLayout(): void {
  window.localStorage.removeItem('orca.scm.layout.v1')
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()))

export const expanded = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:expanded" />
})

export const lockedRepositories = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:locked" lockRepositories />
})

// Shorter than the locked rows plus two minimum bodies: bodies squeeze so all three headers show.
export const shortContainer = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:short" lockRepositories height={130} />
})

const collapse = (frame: HTMLElement, id: string): void => {
  frame
    .querySelector<HTMLButtonElement>(`[data-scm-pane-id="${id}"] button[aria-expanded]`)
    ?.click()
}

export const viewsCollapsed = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:views-collapsed" />,
  interact: (frame) => collapse(frame, 'views')
})

export const oneCollapsed = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:collapsed" />,
  interact: (frame) => collapse(frame, 'changes')
})

// Drags the Changes/Commits boundary up 120px, then presses ArrowDown once on the focused sash (+8px).
export const dragged = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:dragged" />,
  interact: async (frame) => {
    const handle = Array.from(frame.querySelectorAll<HTMLElement>('[role="separator"]')).at(-1)
    if (!handle) {
      throw new Error('No pane sash rendered')
    }
    const top = handle.getBoundingClientRect().top
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientY: top, detail: 1 }))
    window.dispatchEvent(new MouseEvent('mousemove', { clientY: top - 120 }))
    await nextFrame()
    window.dispatchEvent(new MouseEvent('mouseup', { clientY: top - 120 }))
    await nextFrame()
    handle.focus()
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await nextFrame()
  }
})

export const menuOpen = defineFixture({
  width: 300,
  setup: resetLayout,
  render: () => <Stack layoutKey="fixture:menu" />,
  interact: (frame) => {
    frame
      .querySelector('[data-scm-pane-id="changes"] button[aria-haspopup="menu"]')
      ?.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
      )
  }
})
