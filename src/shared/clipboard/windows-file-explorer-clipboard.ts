export type ReadWindowsFileExplorerClipboardOptions = {
  /** When false, only read the Windows clipboard sequence number without enumerating files or probing images. */
  includeFiles?: boolean
}

export type WindowsFileExplorerClipboardSnapshot = {
  sequenceNumber: number | null
  filePaths: string[]
  hasImage: boolean
}
