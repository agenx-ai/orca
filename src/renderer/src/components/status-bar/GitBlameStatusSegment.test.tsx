// @vitest-environment happy-dom

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { i18n } from '@/i18n/i18n'
import zhCatalog from '@/i18n/locales/zh.json'
import { useAppStore } from '@/store/index'
import {
  publishFocusedLineBlame,
  type FocusedLineBlame
} from '../editor/blame/git-blame-line-store'
import { GitBlameStatusSegment } from './GitBlameStatusSegment'

const FIXED_NOW = Date.UTC(2026, 11, 16, 12, 0, 0)
const COMMIT_TIME = Date.UTC(2026, 11, 16, 10, 0, 0)
const CURRENT_USER = { name: 'Ada Lovelace', email: 'ada@example.com' }

const INITIAL_STORE_STATE = {
  activeTabType: useAppStore.getState().activeTabType,
  activeFileId: useAppStore.getState().activeFileId
}

function makeBlame(overrides: {
  author: string
  authorEmail: string
  fileId?: string
  released?: boolean
}): FocusedLineBlame {
  return {
    ownerId: 'editor-1',
    fileId: overrides.fileId ?? 'file-blame-1',
    line: {
      kind: 'commit',
      commit: {
        oid: '1234567890abcdef1234567890abcdef12345678',
        author: overrides.author,
        authorEmail: overrides.authorEmail,
        authorTime: COMMIT_TIME,
        summary: 'Update status bar blame'
      }
    },
    currentUser: CURRENT_USER,
    stale: false,
    released: overrides.released ?? false,
    git: null
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(FIXED_NOW)
  if (!i18n.hasResourceBundle('zh', 'translation')) {
    i18n.addResourceBundle('zh', 'translation', zhCatalog, false, false)
  }
  await i18n.changeLanguage('en')
  useAppStore.setState({
    activeTabType: 'editor',
    activeFileId: 'file-blame-1'
  })
  publishFocusedLineBlame(null)
})

afterEach(async () => {
  cleanup()
  publishFocusedLineBlame(null)
  useAppStore.setState(INITIAL_STORE_STATE)
  await i18n.changeLanguage('en')
  vi.useRealTimers()
})

describe('GitBlameStatusSegment current user display', () => {
  it('renders localized You in English for the current Git user and raw author name for others', () => {
    publishFocusedLineBlame(makeBlame({ author: 'Ada Lovelace', authorEmail: 'ada@example.com' }))
    render(
      <TooltipProvider>
        <GitBlameStatusSegment />
      </TooltipProvider>
    )

    const selfButton = screen.getByRole('button')
    expect(selfButton.textContent).toBe('You, 2 hours ago')
    expect(selfButton.textContent).not.toContain('Ada Lovelace')
    expect(selfButton.getAttribute('aria-label')).toBe('Git blame: You, 2 hours ago')

    act(() => {
      publishFocusedLineBlame(
        makeBlame({ author: 'Grace Hopper', authorEmail: 'grace@example.com' })
      )
    })

    const otherButton = screen.getByRole('button')
    expect(otherButton.textContent).toBe('Grace Hopper, 2 hours ago')
    expect(otherButton.textContent).not.toContain('You')
    expect(otherButton.getAttribute('aria-label')).toBe('Git blame: Grace Hopper, 2 hours ago')
  })

  it('renders localized 你 in Chinese for the current Git user while keeping other author names', async () => {
    await i18n.changeLanguage('zh')
    publishFocusedLineBlame(makeBlame({ author: 'Ada Lovelace', authorEmail: 'ada@example.com' }))
    render(
      <TooltipProvider>
        <GitBlameStatusSegment />
      </TooltipProvider>
    )

    const selfButton = screen.getByRole('button')
    expect(selfButton.textContent).toMatch(/^你, /)
    expect(selfButton.textContent).not.toContain('Ada Lovelace')

    act(() => {
      publishFocusedLineBlame(
        makeBlame({ author: 'Grace Hopper', authorEmail: 'grace@example.com' })
      )
    })

    const otherButton = screen.getByRole('button')
    expect(otherButton.textContent).toMatch(/^Grace Hopper, /)
    expect(otherButton.textContent).not.toContain('你')
  })

  it('hides the status bar blame segment when the blamed file is not the active editor tab', () => {
    publishFocusedLineBlame(makeBlame({ author: 'Ada Lovelace', authorEmail: 'ada@example.com' }))
    const { container } = render(
      <TooltipProvider>
        <GitBlameStatusSegment />
      </TooltipProvider>
    )
    expect(screen.getByRole('button')).not.toBeNull()

    act(() => {
      useAppStore.setState({ activeFileId: 'different-file' })
    })
    expect(container.firstChild).toBeNull()
  })
})
