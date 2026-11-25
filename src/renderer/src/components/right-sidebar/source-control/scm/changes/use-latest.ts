import { useLayoutEffect, useRef } from 'react'

/** The latest render's value, for async flows that must re-check it after an await. */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}
