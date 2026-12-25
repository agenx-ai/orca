import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { admitSshManagedServerStatus } from '../../../shared/remote-runtime/ssh/ssh-managed-server-status-admission'
import { managedUpdateLine } from './ssh-host-server-update-copy'
import { sshHostServerStatusLine } from './ssh-host-server-status-copy'

afterEach(async () => {
  await setRendererUiLanguage('en')
})

describe('managedUpdateLine', () => {
  it('explains terminal-blocked deferrals and points to Remote Orca Servers', () => {
    const admitted = admitSshManagedServerStatus({
      kind: 'managed',
      environmentId: 'env-1',
      update: {
        state: 'deferred',
        code: 'orcad_update_terminals_running',
        detail: '2 terminals running'
      }
    })
    const update =
      admitted.managedServer?.kind === 'managed' ? admitted.managedServer.update : undefined
    expect(update).toEqual({
      state: 'deferred',
      code: 'orcad_update_terminals_running',
      detail: '2 terminals running'
    })
    expect(managedUpdateLine(update!)).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update is pending while terminals run. Open Remote Orca Servers to update now.',
      detail: '2 terminals running'
    })
  })

  it('guides chat and terminal deferrals differently on the SSH host status line', () => {
    const target = { label: 'Build box' }
    const line = (update: Parameters<typeof managedUpdateLine>[0]) => {
      const admitted = admitSshManagedServerStatus({
        kind: 'managed',
        environmentId: 'env-1',
        update
      })
      return sshHostServerStatusLine(target, {
        managedServer: admitted.managedServer
      })
    }
    expect(
      line({
        state: 'deferred',
        code: 'orcad_update_chats_running',
        detail: '2 chats running'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update may interrupt chats. Open Remote Orca Servers to review the update.',
      detail: '2 chats running'
    })
    expect(
      line({
        state: 'deferred',
        code: 'orcad_update_terminals_running',
        detail: '2 terminals running'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update is pending while terminals run. Open Remote Orca Servers to update now.',
      detail: '2 terminals running'
    })
  })

  it('says a failed update leaves the previous version serving and shows why', () => {
    const admitted = admitSshManagedServerStatus({
      kind: 'managed',
      environmentId: 'env-1',
      update: { state: 'failed', detail: 'candidate failed its self-test' }
    })
    expect(
      sshHostServerStatusLine({ label: 'Build box' }, { managedServer: admitted.managedServer })
    ).toEqual({
      tone: 'warning',
      text: 'Runs Orca’s server on its previous version; updating it failed.',
      detail: 'candidate failed its self-test'
    })
  })

  it('keeps the later-connect wording for non-terminal deferrals', () => {
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_activation_fence_busy',
        detail: 'fence busy'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; it updates on a later connect.',
      detail: 'fence busy'
    })
    expect(managedUpdateLine({ state: 'deferred' })).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; it updates on a later connect.'
    })
  })

  it('switches chat and terminal update deferral copy with detail between English and Chinese', async () => {
    await setRendererUiLanguage('en')
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_chats_running',
        detail: '2 chats running'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update may interrupt chats. Open Remote Orca Servers to review the update.',
      detail: '2 chats running'
    })
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_chats_uncounted',
        detail: 'chats uncounted'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update may interrupt chats. Open Remote Orca Servers to review the update.',
      detail: 'chats uncounted'
    })
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_terminal_census_unavailable',
        detail: 'daemon did not answer'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update is pending while terminals run. Open Remote Orca Servers to update now.',
      detail: 'daemon did not answer'
    })

    await setRendererUiLanguage('zh')
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_chats_running',
        detail: '2 chats running'
      })
    ).toEqual({
      tone: 'muted',
      text: '运行 Orca 服务器，更新可能中断正在进行的聊天。可在「远程 Orca 服务器」中查看更新影响。',
      detail: '2 chats running'
    })
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_chats_uncounted',
        detail: 'chats uncounted'
      })
    ).toEqual({
      tone: 'muted',
      text: '运行 Orca 服务器，更新可能中断正在进行的聊天。可在「远程 Orca 服务器」中查看更新影响。',
      detail: 'chats uncounted'
    })
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_update_terminal_census_unavailable',
        detail: 'daemon did not answer'
      })
    ).toEqual({
      tone: 'muted',
      text: '运行 Orca 服务器，有更新待安装（终端运行期间暂缓），可在“远程 Orca 服务器”中立即更新',
      detail: 'daemon did not answer'
    })
  })
})
