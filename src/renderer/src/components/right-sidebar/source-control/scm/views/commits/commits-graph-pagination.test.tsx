// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { GitGraphModel } from '@/components/editor/git-graph/git-graph-model'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import { ScmCommitGraphContinuation, ScmCommitGraphRow } from './scm-commit-graph'

const commit = (id: string, ...parentIds: string[]): GitHistoryItem => ({
  id,
  parentIds,
  subject: id,
  message: id
})

const currentRef = {
  id: 'refs/heads/main',
  name: 'main',
  revision: 'merge',
  category: 'branches' as const
}
const remoteRef = {
  id: 'refs/remotes/origin/main',
  name: 'origin/main',
  revision: 'topic',
  category: 'remote branches' as const
}

function pagedHistory(): { firstPage: GitHistoryResult; fullHistory: GitHistoryResult } {
  const merge = { ...commit('merge', 'main', 'topic', 'p3', 'p4', 'p5'), references: [currentRef] }
  const topic = { ...commit('topic', 'root'), references: [remoteRef] }
  const firstPage: GitHistoryResult = {
    currentRef,
    remoteRef,
    items: [merge, topic],
    hasIncomingChanges: false,
    hasOutgoingChanges: true,
    hasMore: true,
    limit: 2
  }
  const fullHistory: GitHistoryResult = {
    ...firstPage,
    items: [
      ...firstPage.items,
      commit('main', 'root'),
      commit('p3', 'root'),
      commit('p4', 'root'),
      commit('p5', 'root'),
      commit('root')
    ],
    hasMore: false
  }
  return { firstPage, fullHistory }
}

afterEach(() => {
  cleanup()
})

describe('commit graph pagination and overflow lanes', () => {
  it('keeps earlier page rows and their swimlanes unchanged when a later page is appended', () => {
    const model = new GitGraphModel({ stablePageColors: true })
    const { firstPage, fullHistory } = pagedHistory()
    const before = model.update(firstPage).rows
    expect(before.map((row) => row.historyItem.id)).toEqual(['merge', 'topic'])
    expect(before[0]?.outputSwimlanes.map((lane) => lane.id)).toEqual([
      'main',
      'topic',
      'p3',
      'p4',
      'p5'
    ])

    const after = model.update(fullHistory).rows
    expect(after.map((row) => row.historyItem.id)).toEqual([
      'merge',
      'topic',
      'main',
      'p3',
      'p4',
      'p5',
      'root'
    ])
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    for (const index of [0, 1]) {
      expect(after[index]?.inputSwimlanes).toEqual(before[index]?.inputSwimlanes)
      expect(after[index]?.outputSwimlanes).toEqual(before[index]?.outputSwimlanes)
    }
    expect(after[0]?.outputSwimlanes.map((lane) => lane.id)).toEqual([
      'main',
      'topic',
      'p3',
      'p4',
      'p5'
    ])
  })

  it('renders a dashed overflow line at the fourth lane for a row and its continuation beyond four lanes', () => {
    const model = new GitGraphModel({ stablePageColors: true })
    const { firstPage, fullHistory } = pagedHistory()
    model.update(firstPage)
    const row = model.update(fullHistory).rows[0]
    if (!row) {
      throw new Error('Missing first graph row')
    }
    expect(row.outputSwimlanes).toHaveLength(5)

    render(<ScmCommitGraphRow row={row} />)
    const rowSvg = screen.getByTestId('scm-commit-graph').querySelector('svg')
    if (!rowSvg) {
      throw new Error('Missing row graph svg')
    }
    const rowLines = [...rowSvg.querySelectorAll('line')]
    expect(rowLines).toHaveLength(1)
    expect(rowLines[0]?.getAttribute('x1')).toBe('32')
    expect(rowLines[0]?.getAttribute('x2')).toBe('32')
    expect(rowLines[0]?.getAttribute('stroke')).toBe('var(--muted-foreground)')
    expect(rowLines[0]?.getAttribute('stroke-dasharray')).toBe('2 2')

    cleanup()
    render(<ScmCommitGraphContinuation lanes={row.outputSwimlanes} />)
    const continuation = screen.getByTestId('scm-commit-graph-continuation')
    const lines = [...continuation.querySelectorAll('line')]
    expect(lines.map((line) => line.getAttribute('x1'))).toEqual(['8', '16', '24', '32'])
    for (const line of lines.slice(0, 3)) {
      expect(line.getAttribute('stroke-dasharray')).toBeNull()
      expect(line.getAttribute('stroke')).toMatch(/^var\(--/)
    }
    const overflow = lines[3]
    expect(overflow?.getAttribute('x1')).toBe('32')
    expect(overflow?.getAttribute('x2')).toBe('32')
    expect(overflow?.getAttribute('stroke')).toBe('var(--muted-foreground)')
    expect(overflow?.getAttribute('stroke-dasharray')).toBe('2 2')
  })
})
