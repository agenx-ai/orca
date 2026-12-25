import { describe, expect, it } from 'vitest'
import { emptyOrcadActivationRecord } from '../activation/orcad-activation-record'
import {
  availableManagedOrcadUpdate,
  planOrcadUpdateForIntent,
  type OrcadUpdateIntent
} from './orcad-managed-update-decision'

const record = {
  ...emptyOrcadActivationRecord(),
  active: '0.1.0+old',
  activeAppVersion: '1.0.0'
}

function plan(
  intent: OrcadUpdateIntent,
  overrides: {
    record?: typeof record
    candidateVersion?: string | null
    appVersion?: string
    failedBefore?: boolean
  } = {}
) {
  return planOrcadUpdateForIntent(intent, {
    record: overrides.record ?? record,
    candidateVersion: overrides.candidateVersion ?? '0.1.0+new',
    appVersion: overrides.appVersion ?? '1.0.0',
    failedBefore: overrides.failedBefore ?? false
  })
}

describe('planOrcadUpdateForIntent', () => {
  it('skips a build the host already runs on connect and explicit update alike', () => {
    const current = { ...record, active: '0.1.0+new' }
    expect(plan('connect', { record: current })).toEqual({ action: 'skip', reason: 'current' })
    expect(plan('update', { record: current })).toEqual({ action: 'skip', reason: 'current' })
    expect(plan('force', { record: current })).toEqual({ action: 'update' })
  })

  it('lets explicit update retry a build the host rolled back from', () => {
    const rolledBack = { ...record, rolledBackFrom: '0.1.0+new' }
    expect(plan('connect', { record: rolledBack })).toEqual({
      action: 'skip',
      reason: 'rolled-back'
    })
    expect(plan('update', { record: rolledBack })).toEqual({ action: 'update' })
    expect(plan('force', { record: rolledBack })).toEqual({ action: 'update' })
  })

  it('lets explicit update retry after a failure this launch, but connect does not', () => {
    expect(plan('connect', { failedBefore: true })).toEqual({
      action: 'skip',
      reason: 'failed-before'
    })
    expect(plan('update', { failedBefore: true })).toEqual({ action: 'update' })
    expect(plan('force', { failedBefore: true })).toEqual({ action: 'update' })
  })

  it('keeps a newer host protected unless force is explicit', () => {
    expect(plan('connect', { appVersion: '0.9.0' })).toEqual({
      action: 'skip',
      reason: 'host-newer'
    })
    expect(plan('update', { appVersion: '0.9.0' })).toEqual({
      action: 'skip',
      reason: 'host-newer'
    })
    expect(plan('force', { appVersion: '0.9.0' })).toEqual({ action: 'update' })
  })
})

describe('availableManagedOrcadUpdate', () => {
  it('offers an update by app version rather than content hash', () => {
    expect(
      availableManagedOrcadUpdate({
        record: { ...record, activeAppVersion: '1.0.0' },
        candidateVersion: '0.1.0+another-hash',
        appVersion: '1.0.0',
        deferredCandidateVersion: null
      })
    ).toBe('0.1.0+another-hash')
    expect(
      availableManagedOrcadUpdate({
        record: { ...record, activeAppVersion: '1.1.0' },
        candidateVersion: '0.1.0+another-hash',
        appVersion: '1.0.0',
        deferredCandidateVersion: null
      })
    ).toBeNull()
  })

  it('offers an old host only the candidate this desktop deferred', () => {
    const oldHost = { ...emptyOrcadActivationRecord(), active: '0.1.0+old' }
    expect(
      availableManagedOrcadUpdate({
        record: oldHost,
        candidateVersion: '0.1.0+new',
        appVersion: '1.0.0',
        deferredCandidateVersion: null
      })
    ).toBeNull()
    expect(
      availableManagedOrcadUpdate({
        record: oldHost,
        candidateVersion: '0.1.0+new',
        appVersion: '1.0.0',
        deferredCandidateVersion: '0.1.0+new'
      })
    ).toBe('0.1.0+new')
    expect(
      availableManagedOrcadUpdate({
        record: oldHost,
        candidateVersion: '0.1.0+new',
        appVersion: '1.0.0',
        deferredCandidateVersion: '0.1.0+other'
      })
    ).toBeNull()
  })

  it('does not advertise a rolled-back candidate the user chose not to retry', () => {
    expect(
      availableManagedOrcadUpdate({
        record: { ...record, rolledBackFrom: '0.1.0+new' },
        candidateVersion: '0.1.0+new',
        appVersion: '1.0.0',
        deferredCandidateVersion: '0.1.0+new'
      })
    ).toBeNull()
  })
})
