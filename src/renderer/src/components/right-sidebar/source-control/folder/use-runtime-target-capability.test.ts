// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  clearRecentRuntimeCompatibilityFailure,
  clearRuntimeCompatibilityCache
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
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

const target = { kind: 'environment', environmentId: 'env-1' } as const
let host = createCompatibleRuntimeStatusResponse('runtime-old')
const call = vi.fn(async () => host)

function serve(runtimeId: string, withRootRepo: boolean): void {
  host = createCompatibleRuntimeStatusResponse(runtimeId)
  host.result.capabilities = host.result.capabilities?.filter(
    (capability) => withRootRepo || capability !== FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
  )
}

// What the runtime status slice does when the restarted runtime answers.
function reconnect(): void {
  act(() => {
    clearRecentRuntimeCompatibilityFailure(target.environmentId, host.result)
    contact.listeners.forEach((listener) => listener())
  })
}

beforeEach(() => {
  call.mockClear()
  vi.stubGlobal('api', { runtimeEnvironments: { call } })
})

afterEach(() => {
  cleanup()
  clearRuntimeCompatibilityCache()
  contact.listeners.clear()
  vi.unstubAllGlobals()
})

it('follows a host upgrade and rollback across reconnects without reloading', async () => {
  serve('runtime-old', false)
  const { result, rerender } = renderHook(() =>
    useRuntimeTargetCapability(target, FOLDER_ROOT_REPO_RUNTIME_CAPABILITY)
  )
  await waitFor(() => expect(result.current).toBe(false))

  const callsBeforeRerender = call.mock.calls.length
  serve('runtime-new', true)
  rerender()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(call.mock.calls.length).toBe(callsBeforeRerender)
  expect(result.current).toBe(false)

  reconnect()
  await waitFor(() => expect(result.current).toBe(true))

  serve('runtime-rolled-back', false)
  reconnect()
  await waitFor(() => expect(result.current).toBe(false))
})
