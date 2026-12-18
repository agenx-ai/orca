// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { FOLDER_ROOT_REPO_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from './use-runtime-target-capability'

const contact = vi.hoisted(() => ({ listeners: new Set<() => void>() }))
vi.mock('@/runtime/hosts/connections/runtime-host-contact-regained', () => ({
  subscribeRuntimeHostContactRegained: (_environmentId: string, listener: () => void) => {
    contact.listeners.add(listener)
    return () => contact.listeners.delete(listener)
  }
}))

type StatusCall = { selector: string; method: string }
const statusFor = new Map<string, () => unknown>()
const call = vi.fn(async (args: StatusCall) => {
  const respond = statusFor.get(args.selector)
  if (!respond) {
    throw new Error(`no runtime status for ${args.selector}`)
  }
  return respond()
})

function serve(environmentId: string, runtimeId: string, withRootRepo: boolean): void {
  statusFor.set(environmentId, () => {
    const host = createCompatibleRuntimeStatusResponse(runtimeId)
    host.result.capabilities = host.result.capabilities?.filter(
      (capability) => withRootRepo || capability !== FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
    )
    return host
  })
}

beforeEach(() => {
  statusFor.clear()
  call.mockClear()
  vi.stubGlobal('api', { runtimeEnvironments: { call } })
})

afterEach(() => {
  cleanup()
  clearRuntimeCompatibilityCache()
  statusFor.clear()
  contact.listeners.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

it('re-probes when the target switches to another runtime without a reconnect', async () => {
  serve('env-1', 'runtime-1', false)
  serve('env-2', 'runtime-2', true)
  const { result, rerender } = renderHook(
    ({ environmentId }: { environmentId: string }) =>
      useRuntimeTargetCapability(
        { kind: 'environment', environmentId },
        FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
      ),
    { initialProps: { environmentId: 'env-1' } }
  )
  await waitFor(() => expect(result.current).toBe(false))
  expect(call.mock.calls.map(([args]) => args.selector)).toEqual(['env-1'])

  rerender({ environmentId: 'env-2' })
  await waitFor(() => expect(result.current).toBe(true))
  expect(call.mock.calls.map(([args]) => args.selector)).toEqual(['env-1', 'env-2'])
  expect(contact.listeners.size).toBeGreaterThan(0)
})

it('retries a failed probe after three seconds instead of leaving the capability blank', async () => {
  vi.useFakeTimers()
  let attempts = 0
  statusFor.set('env-flaky', () => {
    attempts += 1
    if (attempts === 1) {
      throw new Error('host unreachable')
    }
    const host = createCompatibleRuntimeStatusResponse('runtime-flaky')
    return host
  })

  const { result } = renderHook(() =>
    useRuntimeTargetCapability(
      { kind: 'environment', environmentId: 'env-flaky' },
      FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
    )
  )
  await settle()
  expect(attempts).toBe(1)
  expect(result.current).toBeNull()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_999)
  })
  expect(attempts).toBe(1)

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
  await settle()
  expect(attempts).toBe(2)
  expect(result.current).toBe(true)
})
