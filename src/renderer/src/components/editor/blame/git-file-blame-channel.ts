import { useEffect } from 'react'
import type { editor } from 'monaco-editor'
import { createFileBlameDecorations, type FileBlameArgs } from './git-file-blame-decorations'

/**
 * Links an editor's blame loader with its whole-file blame decorations, so toggling file blame
 * draws from the loaded blame instead of reloading it.
 */
type FileBlameChannel = {
  draw: ((args: FileBlameArgs | null) => void) | null
  wake: (() => void) | null
}

const channels = new Map<string, FileBlameChannel>()

function channelOf(ed: editor.ICodeEditor): FileBlameChannel {
  const id = ed.getId()
  let channel = channels.get(id)
  if (!channel) {
    channel = { draw: null, wake: null }
    channels.set(id, channel)
  }
  return channel
}

function releaseChannel(ed: editor.ICodeEditor, channel: FileBlameChannel): void {
  if (!channel.draw && !channel.wake && channels.get(ed.getId()) === channel) {
    channels.delete(ed.getId())
  }
}

/** `ed`'s whole-file blame drawer while its file is annotated, else null. */
export function fileBlameDrawer(ed: editor.ICodeEditor): FileBlameChannel['draw'] {
  return channels.get(ed.getId())?.draw ?? null
}

/** Register `ed`'s blame loader; a drawer attaching later wakes it to load or redraw. */
export function attachFileBlameLoader(ed: editor.ICodeEditor, wake: () => void): () => void {
  const channel = channelOf(ed)
  channel.wake = wake
  return () => {
    if (channel.wake === wake) {
      channel.wake = null
    }
    releaseChannel(ed, channel)
  }
}

/** Whole-file blame in `ed` while `annotated`, drawn from what its blame loader has loaded. */
export function useFileBlameDecorations(
  ed: editor.IStandaloneCodeEditor | null,
  annotated: boolean
): void {
  useEffect(() => {
    if (!ed || !annotated) {
      return
    }
    const decorations = createFileBlameDecorations(ed)
    const channel = channelOf(ed)
    const draw = (args: FileBlameArgs | null): void => decorations.set(args)
    channel.draw = draw
    channel.wake?.()
    return () => {
      if (channel.draw === draw) {
        channel.draw = null
      }
      releaseChannel(ed, channel)
      decorations.dispose()
    }
  }, [ed, annotated])
}
