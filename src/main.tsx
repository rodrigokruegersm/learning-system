import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Add } from './pages/Add.tsx'
import { Browse } from './pages/Browse.tsx'
import { Deck } from './pages/Deck.tsx'
import { DeckOptions } from './pages/DeckOptions.tsx'
import { Decks } from './pages/Decks.tsx'
import { StatsPage } from './pages/Stats.tsx'
import { Study } from './pages/Study.tsx'
import { TodayPage } from './pages/Today.tsx'

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<TodayPage />} />
        <Route path="/decks" element={<Decks />} />
        <Route path="/decks/:id" element={<Deck />} />
        <Route path="/decks/:id/options" element={<DeckOptions />} />
        <Route path="/study/:deckId" element={<Study />} />
        <Route path="/add" element={<Add />} />
        <Route path="/edit/:noteId" element={<Add />} />
        <Route path="/browse" element={<Browse />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="*" element={<TodayPage />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
