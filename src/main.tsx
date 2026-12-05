import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/literata/400.css'
import '@fontsource/literata/600.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthGate } from './components/AuthGate.tsx'
import { Add } from './pages/Add.tsx'
import { Browse } from './pages/Browse.tsx'
import { Deck } from './pages/Deck.tsx'
import { DeckOptions } from './pages/DeckOptions.tsx'
import { Decks } from './pages/Decks.tsx'
import { StatsPage } from './pages/Stats.tsx'
import { Study } from './pages/Study.tsx'
import { AddBook, BookPage, Library } from './pages/Library.tsx'
import { Reader } from './pages/Reader.tsx'
import { Finish } from './pages/Finish.tsx'
import { Saved } from './pages/Saved.tsx'
import { Learn } from './pages/Learn.tsx'
import { Orient, StartBook } from './pages/Orient.tsx'
import { NewDeck } from './pages/NewDeck.tsx'
import { TodayPage } from './pages/Today.tsx'

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<TodayPage />} />
          <Route path="/decks" element={<Decks />} />
          <Route path="/decks/new" element={<NewDeck />} />
          <Route path="/decks/:id" element={<Deck />} />
          <Route path="/learn/:deckId" element={<Learn />} />
          <Route path="/orient/:deckId/:bookId" element={<Orient />} />
          <Route path="/start/:bookId" element={<StartBook />} />
          <Route path="/library" element={<Library />} />
          <Route path="/library/add" element={<AddBook />} />
          <Route path="/library/:id" element={<BookPage />} />
          <Route path="/library/:id/read/:ord" element={<Reader />} />
          <Route path="/library/:id/finish/:ord" element={<Finish />} />
          <Route path="/saved" element={<Saved />} />
          <Route path="/decks/:id/options" element={<DeckOptions />} />
          <Route path="/study/:deckId" element={<Study />} />
          <Route path="/add" element={<Add />} />
          <Route path="/edit/:noteId" element={<Add />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="*" element={<TodayPage />} />
        </Routes>
      </BrowserRouter>
    </AuthGate>
  </StrictMode>,
)
