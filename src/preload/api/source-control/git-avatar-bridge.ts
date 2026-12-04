import { ipcRenderer } from 'electron'
import { GIT_AVATAR_NETWORK_UNAVAILABLE } from '../../../shared/connector-avatar-scheme'
import type { PreloadApi } from '../../api-types'

export const gitAvatarApi = {
  onAvatarNetworkUnavailable: (callback: (notify: boolean) => void): (() => void) => {
    const listener = (): void => callback(true)
    ipcRenderer.on(GIT_AVATAR_NETWORK_UNAVAILABLE, listener)
    let active = true
    void ipcRenderer.invoke(GIT_AVATAR_NETWORK_UNAVAILABLE).then((unavailable) => {
      if (active && unavailable) {
        callback(false)
      }
    })
    return () => {
      active = false
      ipcRenderer.removeListener(GIT_AVATAR_NETWORK_UNAVAILABLE, listener)
    }
  },
  authorAvatarDataUri: (email: string): Promise<string | null> =>
    ipcRenderer.invoke('git:authorAvatarDataUri', email)
} satisfies Pick<PreloadApi['git'], 'onAvatarNetworkUnavailable' | 'authorAvatarDataUri'>
