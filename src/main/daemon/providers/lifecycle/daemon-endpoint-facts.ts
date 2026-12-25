import {
  getDaemonPidPath,
  getDaemonSocketPath,
  getDaemonTokenPath
} from '../../launch/daemon-spawner'
import { getDaemonRuntimeDirPath } from '../../launch/daemon-launch-paths'
import { PROTOCOL_VERSION } from '../../protocol/daemon-protocol-version'

export function daemonEndpointFactsFor(installed: boolean) {
  if (!installed) {
    return null
  }
  const runtimeDir = getDaemonRuntimeDirPath()
  return {
    runtimeDir,
    socketPath: getDaemonSocketPath(runtimeDir),
    tokenPath: getDaemonTokenPath(runtimeDir),
    pidPath: getDaemonPidPath(runtimeDir),
    protocolVersion: PROTOCOL_VERSION
  }
}
