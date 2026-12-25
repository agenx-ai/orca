import { expect, it } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import { GitGraphModel } from './git-graph-model'

const commit = (id: string, ...parentIds: string[]): GitHistoryItem => ({
  id,
  parentIds,
  subject: id,
  message: id
})

it('appends pages without rebuilding earlier rows when a colored merge parent first becomes visible', () => {
  const currentRef = { id: 'refs/heads/main', name: 'main', revision: 'merge' }
  const remoteRef = { id: 'refs/remotes/origin/main', name: 'origin/main', revision: 'topic' }
  const firstPage: GitHistoryResult = {
    currentRef,
    remoteRef,
    items: [{ ...commit('merge', 'main', 'topic'), references: [currentRef] }],
    hasIncomingChanges: false,
    hasOutgoingChanges: true,
    hasMore: true,
    limit: 1
  }
  const fullHistory = {
    ...firstPage,
    items: [
      ...firstPage.items,
      { ...commit('topic', 'root'), references: [remoteRef] },
      commit('main', 'root'),
      commit('root')
    ],
    hasMore: false
  }
  const model = new GitGraphModel({ stablePageColors: true })
  const merge = model.update(firstPage).rows[0]
  expect(merge?.outputSwimlanes).toEqual([
    { id: 'main', color: 'git-graph-ref' },
    { id: 'topic', color: 'git-graph-remote-ref' }
  ])

  const { rows } = model.update(fullHistory)
  expect(rows.map(({ historyItem }) => historyItem.id)).toEqual(['merge', 'topic', 'main', 'root'])
  expect(rows[0]).toBe(merge)
  expect(rows[1]?.inputSwimlanes).toEqual([
    { id: 'main', color: 'git-graph-ref' },
    { id: 'topic', color: 'git-graph-remote-ref' }
  ])
  expect(rows[3]?.outputSwimlanes).toEqual([])
})
