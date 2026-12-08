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

const EMAIL_KEY = 'ls_login_email'

export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'signed-out' | 'signed-in'>('loading')
  const [authRequired, setAuthRequired] = useState(false)
  const [email, setEmail] = useState<string | null>(null)
  const [inputEmail, setInputEmail] = useState(() => localStorage.getItem(EMAIL_KEY) ?? '')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code' | 'password'>('email')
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
      if (step === 'email') {
        await api.sendCode(inputEmail)
        localStorage.setItem(EMAIL_KEY, inputEmail.trim())
        setCode('')
        setStep('code')
        return
      }
      const res = step === 'code' ? await api.verifyCode(inputEmail, code) : await api.login(inputEmail, password)
      localStorage.setItem(EMAIL_KEY, inputEmail.trim())
      setEmail(res.email)
      setPassword('')
      setCode('')
      setStep('email')
      setStatus('signed-in')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const go = (next: 'email' | 'code' | 'password') => {
    setError(null)
    setStep(next)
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
              <p className="muted">
                {step === 'code' ? `We sent a code to ${inputEmail.trim()}. Type it below.` : 'Sign in to open your private library and review cards.'}
              </p>
            </div>
            <Problem message={error} />
            <form className="stack gap-16" onSubmit={submit}>
              {step !== 'code' && (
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
              )}
              {step === 'code' && (
                <label className="field">
                  <span className="label">Code</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    maxLength={10}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="12345678"
                  />
                </label>
              )}
              {step === 'password' && (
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
              )}
              <button className="btn primary" type="submit" disabled={busy}>
                {step === 'email' ? (busy ? 'Sending…' : 'Email me a code') : busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
            <div className="row gap-16" style={{ justifyContent: 'center' }}>
              {step === 'code' && (
                <button type="button" className="link" onClick={() => go('email')}>
                  Send a new code
                </button>
              )}
              <button type="button" className="link" onClick={() => go(step === 'password' ? 'email' : 'password')}>
                {step === 'password' ? 'Use an email code instead' : 'Use password instead'}
              </button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  return <AuthCtx.Provider value={{ authRequired, email, logout }}>{children}</AuthCtx.Provider>
}
