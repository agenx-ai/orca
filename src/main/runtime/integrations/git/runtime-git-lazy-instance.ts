export function lazyInstance<T>(factory: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null
  return () => {
    if (!promise) {
      promise = factory().catch((error: unknown) => {
        promise = null
        throw error
      })
    }
    return promise
  }
}
