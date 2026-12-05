import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findAnkiProfiles, importAnki } from './anki-import.ts'
import { openDb, setMeta } from './db.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.LS_DATA_DIR ? resolve(process.env.LS_DATA_DIR) : join(root, 'data')
const profiles = findAnkiProfiles()
const wanted = process.argv[2]
const loc = profiles.find((p) => p.profile === wanted) ?? profiles[0]
if (!loc) {
  console.error('Anki was not found on this Mac.')
  process.exit(1)
}
const db = openDb(join(dataDir, 'learning-system.db'))
const summary = await importAnki(db, loc, join(dataDir, 'media'))
await setMeta(db, 'anki_import', JSON.stringify({ at: Date.now(), profile: loc.profile, ...summary }))
console.log(`Imported from the Anki profile "${loc.profile}":`, summary)
