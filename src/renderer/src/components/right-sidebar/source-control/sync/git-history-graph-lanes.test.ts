import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GitHistoryGraphNode } from '../../../../../../shared/git/history/git-history-graph'
import { ScmCommitGraphContinuation } from '../scm/views/commits/scm-commit-graph'
import { GitHistoryGraphSvg } from './git-history-graph-svg'
import { gitHistoryLaneX, projectGitHistoryContinuation } from './git-history-graph-lanes'

const layout = { laneWidth: 8, maxLanes: 4, width: 36 }
const lanes: GitHistoryGraphNode[] = [
  { id: 'main', color: 'git-graph-ref' },
  { id: 'topic-1', color: 'git-graph-lane-1' },
  { id: 'topic-2', color: 'git-graph-lane-2' },
  { id: 'topic-3', color: 'git-graph-lane-3' },
  { id: 'topic-4', color: 'git-graph-lane-4' },
  { id: 'topic-5', color: 'git-graph-lane-5' }
]

describe('compact Git history lanes', () => {
  it('shares one rightmost slot across the excess lanes', () => {
    expect(lanes.map((_, index) => gitHistoryLaneX(index, 8, 4))).toEqual([8, 16, 24, 32, 32, 32])
    expect(projectGitHistoryContinuation(lanes, layout)).toEqual([
      { x: 8, color: 'git-graph-ref' },
      { x: 16, color: 'git-graph-lane-1' },
      { x: 24, color: 'git-graph-lane-2' },
      { x: 32, color: null }
    ])
  })

  it('preserves the fourth lane color when no tracks are omitted', () => {
    expect(projectGitHistoryContinuation(lanes.slice(0, 4), layout)).toEqual([
      { x: 8, color: 'git-graph-ref' },
      { x: 16, color: 'git-graph-lane-1' },
      { x: 24, color: 'git-graph-lane-2' },
      { x: 32, color: 'git-graph-lane-3' }
    ])
    expect(projectGitHistoryContinuation([], layout)).toEqual([])
  })

  it('joins solid and dashed lanes across commit and continuation boundaries as lanes grow and shrink', () => {
    const four = lanes.slice(0, 4)
    const five = [{ ...lanes[0]!, id: 'main-parent' }, ...lanes.slice(1, 5)]
    const continuation = (swimlanes: GitHistoryGraphNode[]) =>
      renderToStaticMarkup(createElement(ScmCommitGraphContinuation, { lanes: swimlanes }))
    const commit = (
      id: string,
      parentIds: string[],
      inputSwimlanes: GitHistoryGraphNode[],
      outputSwimlanes: GitHistoryGraphNode[]
    ) =>
      renderToStaticMarkup(
        createElement(GitHistoryGraphSvg, {
          viewModel: {
            historyItem: { id, parentIds, subject: '', message: '' },
            inputSwimlanes,
            outputSwimlanes,
            kind: 'node'
          },
          laneLayout: layout,
          rowHeight: 22
        })
      )

    const solidContinuation = 'x1="32" x2="32" y1="0" y2="22" stroke="var(--git-graph-lane-3)"'
    const dashedContinuation =
      'x1="32" x2="32" y1="0" y2="22" stroke="var(--muted-foreground)" stroke-dasharray="2 2"'
    expect(continuation(four)).toContain(solidContinuation)
    const merge = commit('main', ['main-parent', 'topic-4'], four, five)
    expect(merge).toContain('d="M 32 0 V 11" fill="none" stroke="var(--git-graph-lane-3)"')
    expect(merge).toContain(
      'x1="32" x2="32" y1="11" y2="22" stroke="var(--muted-foreground)" stroke-dasharray="2 2"'
    )
    expect(continuation(five)).toContain(dashedContinuation)
    const root = commit('topic-4', [], five, five.slice(0, 4))
    expect(root).toContain(
      'x1="32" x2="32" y1="0" y2="11" stroke="var(--muted-foreground)" stroke-dasharray="2 2"'
    )
    expect(root).toContain('d="M 32 11 V 22" fill="none" stroke="var(--git-graph-lane-3)"')
    expect(continuation(five.slice(0, 4))).toContain(solidContinuation)
  })
})
