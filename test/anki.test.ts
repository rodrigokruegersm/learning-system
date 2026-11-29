import { describe, expect, it } from 'vitest'
import { protoFields, renderTemplate, rewriteMedia } from '../server/anki-import.ts'

const ctx = { ord: 0, deck: 'Deck', tags: 't', card: 'Card 1', type: 'Basic' }

describe('Anki templates', () => {
  it('fills fields, conditionals and the front side', () => {
    const fields = { Front: 'cat', Back: 'gato', Extra: '' }
    const q = renderTemplate('{{Front}}{{#Extra}} ({{Extra}}){{/Extra}}{{^Extra}}!{{/Extra}}', fields, { ...ctx, side: 'q' })
    expect(q).toBe('cat!')
    expect(renderTemplate('{{FrontSide}}<hr id=answer>{{Back}} {{type:Back}}', fields, { ...ctx, side: 'a', front: q })).toBe('cat!<hr id=answer>gato ')
  })
  it('renders the right cloze for each card', () => {
    const fields = { Text: 'a {{c1::b}} c {{c2::d::hint}}' }
    expect(renderTemplate('{{cloze:Text}}', fields, { ...ctx, ord: 1, side: 'q' })).toBe('a b c <span class="cloze">[hint]</span>')
    expect(renderTemplate('{{cloze:Text}}', fields, { ...ctx, ord: 0, side: 'a' })).toBe('a <span class="cloze">b</span> c d')
  })
  it('points media at the local folder and leaves web addresses alone', () => {
    expect(rewriteMedia('<img src="my pic.jpg">[sound:a.mp3]<img src="https://x.y/z.png">')).toBe('<img src="/media/my%20pic.jpg"><audio controls src="/media/a.mp3"></audio><img src="https://x.y/z.png">')
  })
  it('reads protobuf strings and numbers', () => {
    const bytes = new Uint8Array([0x08, 0x01, 0x1a, 0x03, 0x61, 0x62, 0x63])
    const f = protoFields(bytes)
    expect(f.get(1)?.[0]).toBe(1)
    expect(new TextDecoder().decode(f.get(3)?.[0] as Uint8Array)).toBe('abc')
  })
})
