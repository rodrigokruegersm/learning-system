import { useEffect, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'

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
  return (
    <div className="app">
      <header className="topbar">
        <span className="wordmark">Learning System</span>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              {label}
            </NavLink>
          ))}
        </nav>
        <button className="btn quiet" onClick={toggle}>
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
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
