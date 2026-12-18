import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { initialsFor } from '@/components/github/github-user-avatar'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  gitAuthorAvatarSrc,
  type GitAvatarSize
} from '../../../../../../../shared/connector-avatar-scheme'

const useAvatarNetwork = create<{ unavailable: boolean }>(() => ({ unavailable: false }))

export function useGitAuthorAvatarNetworkNotice(): void {
  useEffect(
    () =>
      window.api.git?.onAvatarNetworkUnavailable?.((notify) => {
        useAvatarNetwork.setState({ unavailable: true })
        if (notify && useAppStore.getState().settings?.sourceControlShowAvatars !== false) {
          toast.warning(
            translate(
              'sourceControl.avatars.networkUnavailable',
              'Avatars failed to load repeatedly. You can turn off avatars on a private network.'
            ),
            {
              duration: 15_000,
              action: {
                label: translate('sourceControl.avatars.disable', 'Turn off avatars'),
                onClick: () =>
                  void useAppStore.getState().updateSettings({ sourceControlShowAvatars: false })
              }
            }
          )
        }
      }),
    []
  )
}

export function GitAuthorAvatar({
  name,
  email,
  size = 16
}: {
  name?: string
  email?: string
  size?: GitAvatarSize
}): React.JSX.Element {
  const enabled = useAppStoreKey(
    'settings',
    (settings) => settings?.sourceControlShowAvatars === true
  )
  const unavailable = useAvatarNetwork((state) => state.unavailable)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const ident = email?.trim().toLowerCase()
  const showImage = enabled && !unavailable && !!ident
  const showGitHubMark = showImage && ident === 'noreply@github.com'
  const src =
    showImage && !showGitHubMark && window.api.git?.onAvatarNetworkUnavailable
      ? gitAuthorAvatarSrc(ident, size)
      : null

  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted font-semibold leading-none text-muted-foreground',
        size === 16 ? 'size-4 text-3xs' : 'size-8 text-sm'
      )}
    >
      {showGitHubMark ? (
        <GitHubIcon className="size-3/4" />
      ) : (
        <>
          {initialsFor(ident ?? '', name)}
          {src && src !== failedSrc ? (
            <img
              src={src}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 size-full bg-muted object-cover"
              onError={() => setFailedSrc(src)}
            />
          ) : null}
        </>
      )}
    </span>
  )
}
