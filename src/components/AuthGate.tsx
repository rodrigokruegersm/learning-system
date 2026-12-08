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
const REQUEST_KEY = 'ls_login_request'

type Step = 'email' | 'sent' | 'password' | 'approve' | 'approved'

/** The emailed link lands on /?login=<id>#access_token=… Read it once and clean the address bar. */
function readLink(): { requestId: string; accessToken: string | null; problem: string | null } | null {
  const requestId = new URLSearchParams(location.search).get('login')
  if (!requestId) return null
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''))
  history.replaceState(null, '', location.pathname)
  const accessToken = hash.get('access_token')
  return { requestId, accessToken, problem: accessToken ? null : 'That sign-in link has expired or was already used. Ask for a new one.' }
}

const link = readLink()
let linkUsed = false

export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'signed-out' | 'signed-in'>('loading')
  const [authRequired, setAuthRequired] = useState(false)
  const [email, setEmail] = useState<string | null>(null)
  const [inputEmail, setInputEmail] = useState(() => localStorage.getItem(EMAIL_KEY) ?? '')
  const [password, setPassword] = useState('')
  const [requestId, setRequestId] = useState<string | null>(() => localStorage.getItem(REQUEST_KEY))
  const [step, setStep] = useState<Step>(() => (localStorage.getItem(REQUEST_KEY) ? 'sent' : 'email'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const signedIn = (who: string | null) => {
    localStorage.removeItem(REQUEST_KEY)
    setRequestId(null)
    setEmail(who)
    setPassword('')
    setStep('email')
    setStatus('signed-in')
  }

  const forget = () => {
    localStorage.removeItem(REQUEST_KEY)
    setRequestId(null)
  }

  const refresh = async () => {
    try {
      const me = await api.authMe()
      setAuthRequired(me.authRequired)
      setEmail(me.email)
      if (link?.accessToken && link.requestId !== localStorage.getItem(REQUEST_KEY)) {
        // Opened on a different browser than the one that asked: ask before letting that one in.
        setStep('approve')
        setStatus('signed-out')
        return
      }
      if (link?.accessToken && !linkUsed) {
        linkUsed = true
        const res = await api.approveLink(link.requestId, link.accessToken, true)
        signedIn(res.email)
        return
      }
      if (link?.problem && !me.authenticated) setError(link.problem)
      setStatus(me.authenticated ? 'signed-in' : 'signed-out')
    } catch (e) {
      setError((e as Error).message)
      forget()
      setStep('email')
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

  // While waiting for the link to be opened, keep asking the server whether it was.
  useEffect(() => {
    if (status !== 'signed-out' || step !== 'sent' || !requestId) return
    let stop = false
    const check = async () => {
      try {
        const res = await api.claimLink(requestId)
        if (!stop && res.ok) signedIn(res.email ?? null)
      } catch (e) {
        if (stop) return
        setError((e as Error).message)
        forget()
        setStep('email')
      }
    }
    const timer = setInterval(() => void check(), 2500)
    const onShow = () => document.visibilityState === 'visible' && void check()
    document.addEventListener('visibilitychange', onShow)
    return () => {
      stop = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [status, step, requestId])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (step === 'approve' && link?.accessToken) {
        await api.approveLink(link.requestId, link.accessToken, false)
        setStep('approved')
        return
      }
      localStorage.setItem(EMAIL_KEY, inputEmail.trim())
      if (step === 'password') {
        const res = await api.login(inputEmail, password)
        signedIn(res.email)
        return
      }
      const res = await api.sendLink(inputEmail)
      localStorage.setItem(REQUEST_KEY, res.requestId)
      setRequestId(res.requestId)
      setStep('sent')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const go = (next: Step) => {
    setError(null)
    forget()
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
                {step === 'sent' && `We emailed a sign-in link to ${inputEmail.trim()}. Open it and this screen signs in by itself.`}
                {step === 'approve' && 'Another device asked to sign in to your library. Approve it only if that was you.'}
                {step === 'approved' && 'Approved. Go back to the app: it is signed in.'}
                {(step === 'email' || step === 'password') && 'Sign in to open your private library and review cards.'}
              </p>
            </div>
            <Problem message={error} />
            <form className="stack gap-16" onSubmit={submit}>
              {(step === 'email' || step === 'password') && (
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
              {step === 'sent' && <p className="muted">Waiting for you to open the link…</p>}
              {step !== 'sent' && step !== 'approved' && (
                <button className="btn primary" type="submit" disabled={busy}>
                  {step === 'email' && (busy ? 'Sending…' : 'Email me a sign-in link')}
                  {step === 'password' && (busy ? 'Signing in…' : 'Sign in')}
                  {step === 'approve' && (busy ? 'Approving…' : 'Approve sign-in')}
                </button>
              )}
            </form>
            {step !== 'approve' && step !== 'approved' && (
              <div className="row gap-16" style={{ justifyContent: 'center' }}>
                {step === 'sent' && (
                  <button type="button" className="link" onClick={() => go('email')}>
                    Send a new link
                  </button>
                )}
                <button type="button" className="link" onClick={() => go(step === 'password' ? 'email' : 'password')}>
                  {step === 'password' ? 'Use an email link instead' : 'Use password instead'}
                </button>
              </div>
            )}
          </div>
        </main>
      </div>
    )
  }

  return <AuthCtx.Provider value={{ authRequired, email, logout }}>{children}</AuthCtx.Provider>
}
