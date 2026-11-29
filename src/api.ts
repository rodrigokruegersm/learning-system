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
  deck: { id: number; name: string; fullName: string; parentId: number | null; origin: string | null; subDecks: number }
  counts: Counts
  total: number
  options: Options
  optionsOwner: { id: number; name: string } | null
}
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
export type Today = { decks: { id: number; name: string; counts: Counts }[]; total: Counts; minutes: number; studiedDays: number; hasDecks: boolean }
export type Note = { id: number; type: string; fields: Record<string, string>; source: string; tags: string; deckId: number | null; cards: { id: number; front: string; back: string }[] }
export type ImportSummary = { decks: number; notes: number; cards: number; alreadyHad: number; media: number; reviews: number }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...init, headers: init?.body ? { 'content-type': 'application/json' } : undefined })
  } catch {
    throw new Error('The app is not responding. Check that it is still running.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'That did not work.')
  return data as T
}
const body = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) })

export const api = {
  decks: () => call<{ decks: DeckItem[]; studied: { cards: number; seconds: number } }>('/api/decks'),
  deck: (id: number) => call<DeckDetail>(`/api/decks/${id}`),
  createDeck: (name: string, parentId: number | null) => call<{ id: number }>('/api/decks', body('POST', { name, parentId })),
  updateDeck: (id: number, patch: { name?: string; options?: Partial<Options> }) => call<{ options: Options }>(`/api/decks/${id}`, body('PATCH', patch)),
  deleteDeck: (id: number) => call<{ deletedCards: number }>(`/api/decks/${id}`, { method: 'DELETE' }),
  next: (deckId: number) => call<Next>(`/api/study/${deckId}/next`),
  answer: (cardId: number, rating: number, durationMs: number) => call<{ leech: boolean; suspended: boolean }>('/api/study/answer', body('POST', { cardId, rating, durationMs })),
  undo: () => call<{ undone: { cardId: number; deckId: number } | null }>('/api/study/undo', { method: 'POST' }),
  createNote: (n: { type: string; deckId: number; fields: Record<string, string>; source: string; tags: string }) => call<{ noteId: number; cardIds: number[] }>('/api/notes', body('POST', n)),
  note: (id: number) => call<Note>(`/api/notes/${id}`),
  updateNote: (id: number, patch: { fields?: Record<string, string>; source?: string; tags?: string; deckId?: number }) => call<{ ok: true }>(`/api/notes/${id}`, body('PATCH', patch)),
  updateCard: (id: number, front: string, back: string) => call<{ ok: true }>(`/api/cards/${id}`, body('PATCH', { front, back })),
  browse: (q: string, offset = 0) => call<{ rows: BrowseRow[]; total: number }>(`/api/browse?q=${encodeURIComponent(q)}&offset=${offset}`),
  bulk: (ids: number[], action: string, deckId?: number) => call<{ changed: number }>('/api/cards/bulk', body('POST', { ids, action, deckId })),
  stats: (deckId: number | null) => call<Stats>(`/api/stats${deckId ? `?deck=${deckId}` : ''}`),
  today: () => call<Today>('/api/today'),
  anki: () => call<{ profiles: string[]; lastImport: string | null }>('/api/anki'),
  importAnki: () => call<ImportSummary>('/api/anki/import', body('POST', {})),
}
