import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import {
  ORCAD_UPDATE_CHATS_RUNNING_CODE,
  ORCAD_UPDATE_CHATS_UNCOUNTED_CODE
} from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import { UNVERIFIABLE_ORCAD_TERMINAL_CENSUS } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-terminal-census'
import { managedServerOutcomeLabel, terminalCensusLabel } from './managed-server-copy'

const t = (key: string) => key

afterEach(async () => {
  await setRendererUiLanguage('en')
})

describe('managedServerOutcomeLabel', () => {
  it('names a held host even when Stop reports it as unverifiable', () => {
    expect(
      managedServerOutcomeLabel(
        {
          outcome: 'refused',
          code: 'orcad_activation_recovery_required',
          verdict: 'unverifiable'
        },
        t
      )
    ).toBe('auto.components.settings.managedServers.outcome.recoveryRequired')
  })

  it('switches the chats-running outcome between English and Chinese', async () => {
    await setRendererUiLanguage('en')
    expect(
      managedServerOutcomeLabel({
        outcome: 'deferred',
        code: ORCAD_UPDATE_CHATS_RUNNING_CODE
      })
    ).toBe('Not done yet: chats are running on this host. Update when they finish.')
    await setRendererUiLanguage('zh')
    expect(
      managedServerOutcomeLabel({
        outcome: 'deferred',
        code: ORCAD_UPDATE_CHATS_RUNNING_CODE
      })
    ).toBe('尚未完成：此主机上有聊天正在运行。请等待其完成后再更新。')
  })

  it('switches the chats-uncounted outcome between English and Chinese', async () => {
    await setRendererUiLanguage('en')
    expect(
      managedServerOutcomeLabel({
        outcome: 'deferred',
        code: ORCAD_UPDATE_CHATS_UNCOUNTED_CODE
      })
    ).toBe(
      'Not done yet: this host’s server can’t say whether chats are running, and updating would end them. Update when the host is idle.'
    )
    await setRendererUiLanguage('zh')
    expect(
      managedServerOutcomeLabel({
        outcome: 'deferred',
        code: ORCAD_UPDATE_CHATS_UNCOUNTED_CODE
      })
    ).toBe(
      '尚未完成：此主机的服务器无法判断是否有聊天正在运行，更新会中断它们。请在主机空闲时更新。'
    )
  })

  it('switches the terminal-uncounted census and terminal-census-unavailable outcome between English and Chinese', async () => {
    await setRendererUiLanguage('en')
    expect(terminalCensusLabel(UNVERIFIABLE_ORCAD_TERMINAL_CENSUS)).toBe(
      'Running terminals: unknown'
    )
    expect(
      managedServerOutcomeLabel({
        outcome: 'refused',
        code: 'orcad_update_terminal_census_unavailable'
      })
    ).toBe(
      'Not done: Orca couldn’t confirm what is running on this server. Try again when the host is reachable.'
    )

    await setRendererUiLanguage('zh')
    expect(terminalCensusLabel(UNVERIFIABLE_ORCAD_TERMINAL_CENSUS)).toBe('正在运行的终端：未知')
    expect(
      managedServerOutcomeLabel({
        outcome: 'refused',
        code: 'orcad_update_terminal_census_unavailable'
      })
    ).toBe('未完成：Orca 无法确认此服务器上正在运行什么，请在主机可访问时重试')
  })

  it('switches interpolated terminal counts between English and Chinese', async () => {
    const census = {
      liveSessions: 5,
      liveRelays: 2,
      startedSinceActivation: 4,
      daemonProtocolVersion: 61
    }
    await setRendererUiLanguage('en')
    expect(terminalCensusLabel(census)).toBe('Running terminals: 3')
    expect(
      terminalCensusLabel({
        liveSessions: 1,
        startedSinceActivation: 1,
        daemonProtocolVersion: 61
      })
    ).toBe('Running terminals: 1')

    await setRendererUiLanguage('zh')
    expect(terminalCensusLabel(census)).toBe('正在运行的终端：3')
    expect(
      terminalCensusLabel({
        liveSessions: 1,
        startedSinceActivation: 1,
        daemonProtocolVersion: 61
      })
    ).toBe('正在运行的终端：1')
  })
})
