import { describe, expect, it } from 'vitest'
import type { ActivityBarItem } from './activity-bar-buttons'
import { getVisibleRightSidebarActivityItems } from './right-sidebar-activity-visibility'

function item(id: ActivityBarItem['id'], flags: Partial<ActivityBarItem> = {}): ActivityBarItem {
  return { id, icon: () => null, title: id, shortcut: '', ...flags }
}

const items = [
  item('explorer', { onBotPage: true }),
  item('vault'),
  item('workspaces', { folderOnly: true }),
  item('pr-checks', { folderOnly: true }),
  item('source-control', { gitOnly: true }),
  item('checks', { gitOnly: true }),
  item('ports', { remoteHostOnly: true })
]

describe('getVisibleRightSidebarActivityItems', () => {
  it('keeps Source Control (no other Git-only tab) for a folder project outside its folder workspace', () => {
    expect(
      getVisibleRightSidebarActivityItems(items, {
        isFolder: true,
        isFolderWorkspace: false,
        hasRemoteHost: true,
        isBot: false
      }).map((entry) => entry.id)
    ).toEqual(['explorer', 'vault', 'source-control', 'ports'])
  })
})
