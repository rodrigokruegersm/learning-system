export type Counts = { new: number; learn: number; review: number }
export type DeckItem = { id: number; name: string; depth: number; parentId: number | null; origin: string | null; counts: Counts; total: number }
export type Options = {
  newPerDay: number
  maxReviewsPerDay: number
  learningSteps: string
  relearningSteps: string
  desiredRetention: number
  maximumInterval: number
  leechThreshold: number
  leechAction: 'suspend' | 'tag'
  buryNewSiblings: boolean
  buryReviewSiblings: boolean
  newOrder: 'oldest' | 'random'
}
export type DeckDetail = {
  deck: { id: number; name: string; fullName: string; parentId: number | null; origin: string | null; subDecks: number; goal: string }
  books: { id: number; title: string; author: string; sections: number; at: number; orientationId: number | null; oriented: boolean }[]
  learn: { openIdeaId: number | null; doneToday: number; hasMore: boolean; ideas: { id: number; title: string; book: string; doneAt: number; cards: number }[] }
  counts: Counts
  total: number
  options: Options
  optionsOwner: { id: number; name: string } | null
}
export type StudyChoice = { id: string; text: string; correct: boolean }
export type StudyCard = {
  id: number
  noteId: number
  deckId: number
  deckName: string
  type: string
  front: string
  back: string
  css: string | null
  source: string
  tags: string
  leech: boolean
  intervals: Record<1 | 2 | 3 | 4, string>
  kind: 'new' | 'learn' | 'review'
  choices: StudyChoice[]
  origin: { bookId: number | null; ord: number; start: number; passage: string; explanation: string } | null
}
export type Next = { card: StudyCard | null; counts: Counts; nextLearnAt: number | null }
export type BrowseRow = { id: number; noteId: number; question: string; deck: string; state: 'New' | 'Learning' | 'Review' | 'Suspended' | 'Buried'; due: number | null; interval: number; lapses: number; leech: boolean }
export type Stats = {
  today: { cards: number; minutes: number; correctPct: number | null }
  retention: { pct: number | null; reviews: number; target: number | null }
  forecast: number[]
  forecastTotal: number
  calendar: { day: number; count: number }[]
  cards: { label: string; count: number }[]
  answers: { label: string; count: number }[]
  totalCards: number
}
export type ActivityKind = 'login' | 'card' | 'deck' | 'passage' | 'highlight' | 'learning'
export type Progress = {
  today: string
  checkedInToday: boolean
  completedToday: boolean
  streak: number
  bestStreak: number
  totalActiveDays: number
  totalLoginDays: number
  totalXp: number
  todayXp: number
  level: { number: number; title: string; xpIntoLevel: number; xpForNext: number; pct: number }
  week: { day: string; weekday: string; isToday: boolean; checkedIn: boolean; completed: boolean; xp: number }[]
  quests: {
    passage: { done: boolean; count: number }
    deck: { done: boolean; cards: number; rounds: number }
    learning: { done: boolean; count: number }
  }
  todayLog: { id: number; kind: ActivityKind; label: string; xp: number; at: number }[]
  counts: { passages: number; decks: number; cards: number; learnings: number; highlights: number }
}
export type Today = { decks: { id: number; name: string; counts: Counts }[]; total: Counts; minutes: number; studiedDays: number; hasDecks: boolean; learn: { id: number; name: string; inProgress: boolean }[]; books: Book[]; progress: Progress }
export type Note = { id: number; type: string; fields: Record<string, string>; source: string; tags: string; deckId: number | null; cards: { id: number; front: string; back: string }[] }
export type ImportSummary = { decks: number; notes: number; cards: number; alreadyHad: number; media: number; reviews: number }

export type Book = { id: number; title: string; author: string; format: string; words: number; sections: number; stage: 'new' | 'starting' | 'reading'; decks: { id: number; name: string }[] }
export type BookDetail = { id: number; title: string; author: string; format: string; chars: number; sections: { ord: number; title: string; chars: number }[]; decks: { id: number; name: string }[]; recalls: { ord: number; explained: boolean; cards: number }[] }
export type SectionText = { book: { id: number; title: string; author: string }; ord: number; title: string; text: string; last: number }
export type ProposedCard = { type: 'basic' | 'cloze' | 'case'; front: string; back: string }
export type Feedback = { criteria: { criterion: string; met: boolean; note: string }[]; limits_note: string; verdict: 'not_yet' | 'partly' | 'solid'; cards: ProposedCard[] }
export type Idea = {
  id: number
  deckId: number
  deckName: string
  status: 'open' | 'done' | 'skipped'
  question: string
  guess: string | null
  title: string | null
  passage: string | null
  gap: string | null
  source: { book: string; section: string; bookId: number | null; sectionOrd: number }
  explanation: string | null
  limits: string | null
  feedback: Feedback | null
}

export type OrientRow = {
  id: number
  label: string
  prompt: string
  guess: string | null
  sure: boolean
  sectionOrd: number
  section: string
  inBook: boolean
  passage: string
  ideaId: number | null
  ideaOpen: boolean
  explanation: string
  verdict: string | null
  applied: string
  appliedAt: number | null
  color: 'green' | 'amber' | 'white'
  sureWrong: boolean
}
export type Orientation = {
  id: number
  deck: { id: number; name: string }
  book: { id: number; title: string; author: string }
  purpose: 'apply' | 'change' | 'know'
  anchor: string
  audience: string
  due: string
  baseline: string
  kind: string
  step: 'cases' | 'map' | 'surprise' | 'done'
  commitment: string
  toc: { ord: number; title: string }[]
  thesis: { text: string; section: string } | null
  suggest: { ord: number; reason: string } | null
  startOrd: number
  surprise: { rowId: number; label: string; guess: string; passage: string; section: string } | null
  rows: OrientRow[]
}
export type OrientStart = { deckId: number; bookId: number; purpose: 'apply' | 'change' | 'know'; anchor: string; audience?: string; due?: string; baseline?: string; questions?: string[]; replace?: boolean }

export type Color = 'yellow' | 'green' | 'blue' | 'red' | 'ink'
export type Stroke = { tool: 'pen' | 'pencil' | 'marker'; color: Color; size: number; points: [number, number, number][] }
export type AiWhat = 'answer' | 'diagram' | 'picture'
export type Mark = {
  id: number
  bookId: number
  ord: number
  kind: 'highlight' | 'visual' | 'ink'
  start: number
  end: number
  quote: string
  color: Color | 'ai'
  body: string
  title: string
  by: 'me' | 'ai'
  what: string
  ask: string
  replyTo: number | null
  status: 'ready' | 'working' | 'failed'
  error: string
  hasImage: boolean
  anchor: string
  stroke: Stroke | null
  at: number
  cards: number
}
export type CardKind = 'idea' | 'situation' | 'exact' | 'image'
export type Proposal = { kind: CardKind; front: string; back: string; markId?: number; start: number; end: number; passage: string }
export type Point = { point: string; met: boolean; hint: string; start?: number; end?: number; passage?: string }
export type CheckResult = { id: number; verdict: 'solid' | 'partly' | 'not_yet'; points: Point[]; proposals: Proposal[]; cards: number; cap: number }
export type FinishInfo = { book: { id: number; title: string }; title: string; purpose: string; kept: { id: number; kind: string; start: number; end: number; quote: string; body: string; title: string; image: number | null; cards: number }[]; cards: number; cap: number; last: { verdict: string; at: number | null } | null; next: number | null }
export type SavedItem = { type: 'highlight' | 'note' | 'visual' | 'drawing'; section: string; mark: Mark; under: string; strokes: Stroke[] }

export function localDay(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function notifyProgressChanged() {
  window.dispatchEvent(new Event('progress:updated'))
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    const headers: Record<string, string> = { 'x-local-day': localDay() }
    if (typeof init?.body === 'string') headers['content-type'] = 'application/json'
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new Error('The app is not responding. Check your connection and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    window.dispatchEvent(new Event('auth:required'))
  }
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'That did not work.')
  return data as T
}
const body = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) })

async function addBookFile(file: File): Promise<{ id: number; title: string; author: string; sections: number }> {
  // Vercel caps serverless request bodies at 4.5 MB, so larger files go directly to Supabase Storage first.
  if (file.size > 3.5 * 1024 * 1024) {
    const prep = await call<{ direct: boolean; path?: string; signedUrl?: string }>('/api/books/upload-url', body('POST', { name: file.name }))
    if (prep.direct && prep.signedUrl && prep.path) {
      const put = await fetch(prep.signedUrl, {
        method: 'PUT',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      })
      if (!put.ok) throw new Error('Could not upload that book file.')
      return call<{ id: number; title: string; author: string; sections: number }>('/api/books/from-storage', body('POST', { path: prep.path, name: file.name }))
    }
  }
  return call<{ id: number; title: string; author: string; sections: number }>(`/api/books?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
}

export const api = {
  authMe: () => call<{ authRequired: boolean; authenticated: boolean; email: string | null }>('/api/auth/me'),
  login: (email: string, password: string) => call<{ ok: true; email: string }>('/api/auth/login', body('POST', { email, password })),
  sendLink: (email: string) => call<{ ok: true; requestId: string }>('/api/auth/link', body('POST', { email })),
  approveLink: (requestId: string, accessToken: string, here: boolean) => call<{ ok: true; email: string }>('/api/auth/link/approve', body('POST', { requestId, accessToken, here })),
  claimLink: (requestId: string) => call<{ ok: boolean; pending?: boolean; email?: string }>('/api/auth/link/claim', body('POST', { requestId })),
  logout: () => call<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  decks: () => call<{ decks: DeckItem[]; studied: { cards: number; seconds: number } }>('/api/decks'),
  deck: (id: number) => call<DeckDetail>(`/api/decks/${id}`),
  createDeck: (name: string, parentId: number | null, extra?: { goal?: string; bookIds?: number[] }) => call<{ id: number }>('/api/decks', body('POST', { name, parentId, ...extra })),
  updateDeck: (id: number, patch: { name?: string; options?: Partial<Options>; goal?: string; bookIds?: number[] }) => call<{ options: Options }>(`/api/decks/${id}`, body('PATCH', patch)),
  deleteDeck: (id: number) => call<{ deletedCards: number }>(`/api/decks/${id}`, { method: 'DELETE' }),
  next: (deckId: number) => call<Next>(`/api/study/${deckId}/next`),
  answer: async (cardId: number, rating: number, durationMs: number) => {
    const res = await call<{ leech: boolean; suspended: boolean }>('/api/study/answer', body('POST', { cardId, rating, durationMs }))
    notifyProgressChanged()
    return res
  },
  undo: () => call<{ undone: { cardId: number; deckId: number } | null }>('/api/study/undo', { method: 'POST' }),
  createNote: (n: { type: string; deckId: number; fields: Record<string, string>; source: string; tags: string }) => call<{ noteId: number; cardIds: number[] }>('/api/notes', body('POST', n)),
  note: (id: number) => call<Note>(`/api/notes/${id}`),
  updateNote: (id: number, patch: { fields?: Record<string, string>; source?: string; tags?: string; deckId?: number }) => call<{ ok: true }>(`/api/notes/${id}`, body('PATCH', patch)),
  updateCard: (id: number, front: string, back: string) => call<{ ok: true }>(`/api/cards/${id}`, body('PATCH', { front, back })),
  browse: (q: string, offset = 0) => call<{ rows: BrowseRow[]; total: number }>(`/api/browse?q=${encodeURIComponent(q)}&offset=${offset}`),
  bulk: (ids: number[], action: string, deckId?: number) => call<{ changed: number }>('/api/cards/bulk', body('POST', { ids, action, deckId })),
  stats: (deckId: number | null) => call<Stats>(`/api/stats${deckId ? `?deck=${deckId}` : ''}`),
  today: () => call<Today>('/api/today'),
  progress: () => call<Progress>('/api/progress'),
  logActivity: async (a: { kind: ActivityKind; xp?: number; label?: string; refId?: number | null; oncePerDay?: boolean; oncePerRefPerDay?: boolean }) => {
    const res = await call<{ logged: boolean; xp: number; progress: Progress }>('/api/activity', body('POST', a))
    notifyProgressChanged()
    return res
  },
  anki: () => call<{ profiles: string[]; lastImport: string | null }>('/api/anki'),
  books: () => call<{ books: Book[] }>('/api/books'),
  openBook: (id: number) => call<{ deckId: number }>(`/api/books/${id}/open`, { method: 'POST' }),
  book: (id: number) => call<BookDetail>(`/api/books/${id}`),
  section: (bookId: number, ord: number) => call<SectionText>(`/api/books/${bookId}/sections/${ord}`),
  addBook: addBookFile,
  updateBook: (id: number, patch: { title?: string; author?: string }) => call<{ ok: true }>(`/api/books/${id}`, body('PATCH', patch)),
  deleteBook: (id: number) => call<{ ok: true }>(`/api/books/${id}`, { method: 'DELETE' }),
  learnNext: (deckId: number) => call<Idea>(`/api/learn/${deckId}/next`, { method: 'POST' }),
  idea: (id: number) => call<Idea>(`/api/learn/ideas/${id}`),
  guess: (id: number, guess: string) => call<Idea>(`/api/learn/ideas/${id}/guess`, body('POST', { guess })),
  explain: (id: number, explanation: string, limits: string) => call<Idea>(`/api/learn/ideas/${id}/explain`, body('POST', { explanation, limits })),
  finishIdea: (id: number, cards: ProposedCard[]) => call<{ added: number }>(`/api/learn/ideas/${id}/finish`, body('POST', { cards })),
  skipIdea: (id: number) => call<{ ok: true }>(`/api/learn/ideas/${id}/skip`, { method: 'POST' }),
  suggest: (cardId: number, answer: string) => call<{ rating: 1 | 2 | 3 | 4; reason: string }>('/api/study/suggest', body('POST', { cardId, answer })),
  marks: (bookId: number, ord: number) => call<{ marks: Mark[] }>(`/api/books/${bookId}/sections/${ord}/marks`),
  addHighlight: async (m: { bookId: number; ord: number; start: number; end: number; color: Color; body?: string }) => {
    const res = await call<Mark>('/api/marks', body('POST', m))
    notifyProgressChanged()
    return res
  },
  addInk: (m: { bookId: number; ord: number; anchor: string; stroke: Stroke }) => call<Mark>('/api/marks/ink', body('POST', m)),
  askAi: (m: { bookId: number; ord: number; what: AiWhat; start: number; end: number; ask?: string; replyTo?: number }) => call<{ id: number }>('/api/marks/ai', body('POST', m)),
  retryMark: (id: number) => call<{ id: number }>(`/api/marks/${id}/retry`, { method: 'POST' }),
  updateMark: (id: number, patch: { color?: Color; body?: string }) => call<Mark>(`/api/marks/${id}`, body('PATCH', patch)),
  deleteMark: (id: number) => call<{ ok: true }>(`/api/marks/${id}`, { method: 'DELETE' }),
  recallCheck: (m: { bookId: number; ord: number; kind: 'passage' | 'chapter'; start?: number; end?: number; text: string; id?: number }) => call<CheckResult>('/api/recall/check', body('POST', m)),
  recallPropose: (id: number, picks: { start: number; end: number }[]) => call<{ groups: { start: number; end: number; passage: string; options: Proposal[] }[] }>(`/api/recall/${id}/propose`, body('POST', { picks })),
  recallAdd: (id: number, cards: Proposal[]) => call<{ added: number; cards: number; cap: number; deck: { id: number; name: string } }>(`/api/recall/${id}/cards`, body('POST', { cards })),
  recallDone: (id: number) => call<{ ok: true }>(`/api/recall/${id}/done`, { method: 'POST' }),
  finishInfo: (bookId: number, ord: number) => call<FinishInfo>(`/api/books/${bookId}/sections/${ord}/finish`),
  saved: () => call<{ books: { id: number; title: string }[]; items: SavedItem[] }>('/api/saved'),
  tutor: () => call<{ mode: 'api' | 'claude-code' | 'none'; pictures: boolean }>('/api/tutor'),
  orientFor: (deckId: number, bookId: number) => call<{ orientation: Orientation | null }>(`/api/orient?deck=${deckId}&book=${bookId}`),
  orient: (id: number) => call<Orientation>(`/api/orient/${id}`),
  orientStart: (input: OrientStart) => call<Orientation>('/api/orient', body('POST', input)),
  orientAnswers: (id: number, answers: { rowId: number; guess: string; sure: boolean }[]) => call<Orientation>(`/api/orient/${id}/answers`, body('POST', { answers })),
  orientChoose: (id: number, ord: number) => call<Orientation>(`/api/orient/${id}/start`, body('POST', { ord })),
  orientCommit: (id: number, commitment: string) => call<Orientation>(`/api/orient/${id}/commit`, body('POST', { commitment })),
  orientRestart: (id: number) => call<{ ok: true }>(`/api/orient/${id}`, { method: 'DELETE' }),
  orientAddRow: (id: number, label: string) => call<Orientation>(`/api/orient/${id}/rows`, body('POST', { label })),
  orientUpdateRow: (rowId: number, patch: { label?: string; applied?: string }) => call<Orientation>(`/api/orient/rows/${rowId}`, body('PATCH', patch)),
  orientDeleteRow: (rowId: number) => call<Orientation>(`/api/orient/rows/${rowId}`, { method: 'DELETE' }),
  orientOpenRow: (rowId: number) => call<{ ideaId: number; deckId: number }>(`/api/orient/rows/${rowId}/open`, { method: 'POST' }),
  importAnki: () => call<ImportSummary>('/api/anki/import', body('POST', {})),
}
