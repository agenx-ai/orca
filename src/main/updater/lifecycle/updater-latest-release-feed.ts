import { MAIN_RELEASE_REPO } from '../../../shared/updater/release-channel'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'

/** The generic feed of the latest release in the repo this build updates from. */
export function getLatestReleaseFeedOptions(): ReturnType<typeof getGenericUpdateFeedOptions> {
  return getGenericUpdateFeedOptions(
    `https://github.com/${MAIN_RELEASE_REPO}/releases/latest/download`
  )
}
