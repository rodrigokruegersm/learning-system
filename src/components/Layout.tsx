import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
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

export function Layout({ width = 'w-880', children }: { width?: string; children: ReactNode }) {
  const { theme, toggle } = useTheme()
  const { authRequired, logout } = useAuth()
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
