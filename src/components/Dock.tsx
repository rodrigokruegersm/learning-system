import type { Color } from '../api.ts'

export type Tool = 'read' | 'highlighter' | 'pen' | 'pencil' | 'eraser'
export type Setup = { color: Color; size: number }
export const SIZES = [2, 4, 7]
export const COLORS: Color[] = ['ink', 'yellow', 'green', 'blue', 'red']
export const COLOR_NAME: Record<Color, string> = { ink: 'Black', yellow: 'Yellow', green: 'Green', blue: 'Blue', red: 'Red' }

const TOOLS: [Exclude<Tool, 'read'>, string, string][] = [
  ['highlighter', 'Highlighter', 'H'],
  ['pen', 'Pen', 'P'],
  ['pencil', 'Pencil', 'N'],
  ['eraser', 'Eraser', 'E'],
]

/** The tools stand upright in the tray, tip up, and the one in use is lifted out. */
function Shape({ tool }: { tool: Exclude<Tool, 'read'> }) {
  const body = { fill: 'var(--paper)', stroke: 'var(--ink-1)', strokeWidth: 1.5, strokeLinejoin: 'round' as const }
  return (
    <svg width="40" height="84" viewBox="0 0 40 84" aria-hidden>
      {tool === 'pen' && (
        <>
          <path d="M20 3 L27 26 L13 26 Z" {...body} />
          <path d="M20 3 L22.6 11.5 L17.4 11.5 Z" fill="currentColor" />
          <rect x="11" y="26" width="18" height="60" {...body} />
          <rect x="11" y="34" width="18" height="6" fill="currentColor" />
        </>
      )}
      {tool === 'pencil' && (
        <>
          <path d="M20 4 L29 28 L11 28 Z" {...body} />
          <path d="M20 4 L23.4 13 L16.6 13 Z" fill="currentColor" />
          <rect x="11" y="28" width="18" height="60" {...body} />
          <path d="M17 28 V86 M23 28 V86" stroke="var(--ink-1)" strokeWidth="1" />
        </>
      )}
      {tool === 'highlighter' && (
        <>
          <path d="M14 14 L26 8 V24 H14 Z" fill="currentColor" stroke="var(--ink-1)" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M14 24 H26 L31 36 H9 Z" {...body} />
          <rect x="9" y="36" width="22" height="50" {...body} />
        </>
      )}
      {tool === 'eraser' && (
        <>
          <path d="M11 20 Q11 10 20 10 Q29 10 29 20 V34 H11 Z" fill="var(--learn-bg)" stroke="var(--ink-1)" strokeWidth="1.5" />
          <rect x="11" y="34" width="18" height="52" {...body} />
        </>
      )}
    </svg>
  )
}

export function Dock({ tool, setTool, setup, setSetup, undo, redo, canUndo, canRedo }: {
  tool: Tool
  setTool: (t: Tool) => void
  setup: Record<string, Setup>
  setSetup: (t: Tool, s: Setup) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}) {
  const s = setup[tool]
  return (
    <div className="dock" role="toolbar" aria-label="Drawing tools">
      <button className={`dock-btn ${tool === 'read' ? 'on' : ''}`} onClick={() => setTool('read')} title="Read and select text (V)" aria-pressed={tool === 'read'}>Read</button>
      <div className="dock-pens">
        {TOOLS.map(([t, name, key]) => (
          <button key={t} className={`dock-pen ${tool === t ? 'on' : ''}`} style={{ color: t === 'eraser' ? undefined : `var(--i-${setup[t].color})` }} onClick={() => setTool(tool === t ? 'read' : t)} title={`${name} (${key})`} aria-label={name} aria-pressed={tool === t}>
            <Shape tool={t} />
          </button>
        ))}
      </div>
      {s && (
        <>
          <span className="dock-line" />
          <div className="row gap-8">
            {COLORS.map((c) => (
              <button key={c} className={`swatch ${s.color === c ? 'on' : ''}`} style={{ background: `var(--i-${c})` }} onClick={() => setSetup(tool, { ...s, color: c })} aria-label={COLOR_NAME[c]} title={COLOR_NAME[c]} />
            ))}
          </div>
          <span className="dock-line" />
          <div className="row">
            {SIZES.map((n, i) => (
              <button key={n} className={`dock-size ${s.size === n ? 'on' : ''}`} onClick={() => setSetup(tool, { ...s, size: n })} aria-label={['Thin', 'Medium', 'Thick'][i]} title={['Thin', 'Medium', 'Thick'][i]}>
                <span style={{ width: 4 + n * 1.6, height: 4 + n * 1.6 }} />
              </button>
            ))}
          </div>
        </>
      )}
      <span className="dock-line" />
      <button className="dock-btn" onClick={undo} disabled={!canUndo} title="Undo (⌘Z)">Undo</button>
      <button className="dock-btn" onClick={redo} disabled={!canRedo} title="Redo (⇧⌘Z)">Redo</button>
    </div>
  )
}
