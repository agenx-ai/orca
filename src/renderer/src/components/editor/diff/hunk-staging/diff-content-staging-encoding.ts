/**
 * Partial staging writes the diff text back through `hash-object --stdin` as UTF-8, so a side the host
 * decoded from another encoding (UTF-16/legacy) must not be staged or reverted from the diff.
 * The host stamps `modifiedUtf8DiskSignature` only when the modified side was decoded that way;
 * a UTF-8 BOM is decoded as UTF-8, so it keeps the signature absent and remains stageable.
 */
export function isPartialStagingEncodingSafe(
  diff: { modifiedUtf8DiskSignature?: string } | null | undefined
): boolean {
  return diff?.modifiedUtf8DiskSignature === undefined
}
