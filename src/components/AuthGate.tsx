import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../api.ts'
import { Problem } from './Layout.tsx'

type AuthState = {
  authRequired: boolean
  email: string | null
  logout: () => Promise<void>
}

const AuthCtx = createContext<AuthState>({ authRequired: false, email: null, logout: async () => {} })

export function useAuth() {
  return useContext(AuthCtx)
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'signed-out' | 'signed-in'>('loading')
  const [authRequired, setAuthRequired] = useState(false)
  const [email, setEmail] = useState<string | null>(null)
  const [inputEmail, setInputEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = async () => {
    try {
      const me = await api.authMe()
      setAuthRequired(me.authRequired)
      setEmail(me.email)
      setStatus(me.authenticated ? 'signed-in' : 'signed-out')
    } catch (e) {
      setError((e as Error).message)
      setStatus('signed-out')
    }
  }

  useEffect(() => {
    void refresh()
    const onReq = () => {
      setAuthRequired(true)
      setStatus('signed-out')
    }
    window.addEventListener('auth:required', onReq)
    return () => window.removeEventListener('auth:required', onReq)
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.login(inputEmail, password)
      setEmail(res.email)
      setPassword('')
      setStatus('signed-in')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    await api.logout().catch(() => undefined)
    setEmail(null)
    setStatus('signed-out')
  }

  if (status === 'loading') {
    return (
      <div className="app">
        <main className="page w-640" style={{ paddingTop: '20vh' }}>
          <p className="muted">Opening your library…</p>
        </main>
      </div>
    )
  }

  if (status === 'signed-out') {
    return (
      <div className="app">
        <main className="page w-640" style={{ paddingTop: '14vh' }}>
          <div className="card stack gap-16" style={{ maxWidth: 420, margin: '0 auto', padding: '28px' }}>
            <div className="stack gap-4">
              <h1>Learning System</h1>
              <p className="muted">Sign in to open your private library and review cards.</p>
            </div>
            <Problem message={error} />
            <form className="stack gap-16" onSubmit={submit}>
              <label className="field">
                <span className="label">Email</span>
                <input
                  type="email"
                  autoComplete="email"
                  autoFocus
                  required
                  value={inputEmail}
                  onChange={(e) => setInputEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <label className="field">
                <span className="label">Password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="btn primary" type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          </div>
        </main>
      </div>
    )
  }

  return <AuthCtx.Provider value={{ authRequired, email, logout }}>{children}</AuthCtx.Provider>
}
