import { useCallback, useEffect, useState } from 'react'

/** Load something from the server; `reload` fetches it again. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => {
    load().then(
      (d) => {
        setData(d)
        setError(null)
      },
      (e: Error) => setError(e.message),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(reload, [reload])
  return { data, error, reload, setData }
}

/** Keyboard shortcuts that stay quiet while the user is typing in a field. */
export function useKeys(handler: (e: KeyboardEvent, typing: boolean) => void, deps: unknown[]) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      handler(e, typing)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export function deckOptions(decks: { id: number; name: string; depth: number }[]) {
  return decks.map((d) => ({ id: d.id, label: `${'   '.repeat(d.depth)}${d.name}` }))
}
