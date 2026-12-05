import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { api, type Progress } from '../api.ts'
import { useAuth } from './AuthGate.tsx'

const NAV: [string, string][] = [
  ['/', 'Today'],
  ['/library', 'Library'],
  ['/saved', 'Saved'],
  ['/decks', 'Decks'],
  ['/add', 'Add'],
  ['/browse', 'Browse'],
  ['/stats', 'Stats'],
]

export function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])
  return { theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }
}

export function useProgress() {
  const [progress, setProgress] = useState<Progress | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => {
      api.progress().then(
        (p) => {
          if (alive) setProgress(p)
        },
        () => undefined,
      )
    }
    load()
    window.addEventListener('progress:updated', load)
    return () => {
      alive = false
      window.removeEventListener('progress:updated', load)
    }
  }, [])
  return progress
}

export function Layout({ width = 'w-880', children }: { width?: string; children: ReactNode }) {
  const { theme, toggle } = useTheme()
  const { authRequired, logout } = useAuth()
  const progress = useProgress()
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="wordmark">
          <img src="/favicon.svg" alt="" width={22} height={22} className="wordmark-icon" />
          <span>Learning System</span>
        </Link>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="row gap-8">
          {progress && (
            <Link
              to="/"
              className={`nav-streak ${progress.completedToday ? 'lit' : 'pending'}`}
              title={
                progress.completedToday
                  ? `${progress.streak}-day streak active! ${progress.totalXp} XP · Lv ${progress.level.number} ${progress.level.title}`
                  : `Complete 1 goal today to light your flame (${progress.totalXp} XP)`
              }
            >
              <span aria-hidden="true">🔥</span>
              <span className="num">{progress.streak}</span>
              <span className="nav-xp-sep" aria-hidden="true">·</span>
              <span className="small num">Lv {progress.level.number}</span>
            </Link>
          )}
          <button className="btn quiet" onClick={toggle}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          {authRequired && (
            <button className="btn quiet" onClick={() => void logout()}>
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className={`page ${width}`}>{children}</main>
    </div>
  )
}

export function CountsInline({ c }: { c: { new: number; learn: number; review: number } }) {
  return (
    <span className="row gap-16">
      <span>
        <span className="num c-due">{c.review}</span> <span className="muted">to review</span>
      </span>
      <span>
        <span className="num c-learn">{c.learn}</span> <span className="muted">learning</span>
      </span>
      <span>
        <span className="num c-new">{c.new}</span> <span className="muted">new</span>
      </span>
    </span>
  )
}

export function Problem({ message }: { message: string | null }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null
}
