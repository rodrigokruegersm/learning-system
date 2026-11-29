import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { TutorError } from './tutor.ts'

/** Draws a described scene and returns the file name it was saved under, without its folder. */
export type Draw = (scene: string, dir: string, name: string) => Promise<string>

const STYLE = `Style: editorial ink illustration, confident black line work on a plain white background, one muted blue accent, generous empty space. Landscape, 3:2. No words, letters, numbers, captions or signatures anywhere in the image.`

function findCodex(): string | null {
  const dirs = [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin')]
  for (const d of dirs) if (d && existsSync(join(d, 'codex'))) return join(d, 'codex')
  return null
}

const run = (bin: string, args: string[], input: string, timeoutMs: number, cwd?: string) =>
  new Promise<{ out: string; err: string; code: number | null }>((resolve) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', () => { clearTimeout(timer); resolve({ out, err: 'could not start', code: 1 }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ out, err, code }) })
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })

/**
 * Pictures come from the Codex install on this Mac, on the reader's own ChatGPT login.
 * It gets a scene description only, never the book's text, and can do nothing but draw.
 */
export function makeDraw(): Draw | null {
  const bin = findCodex()
  if (!bin) return null
  return async (scene, dir, name) => {
    const cwd = join(tmpdir(), 'learning-system-draw')
    mkdirSync(cwd, { recursive: true })
    const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '-c', 'features.shell_tool=false', '-c', 'features.unified_exec=false', '-c', 'features.apps=false', '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"', '-']
    const { out, err } = await run(bin, args, `Generate exactly one image with your image generation tool, then stop.\n\nScene: ${scene}\n\n${STYLE}`, 300_000, cwd)
    const thread = /"thread_id":"([\w-]+)"/.exec(out)?.[1]
    const made = thread ? join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'generated_images', thread) : ''
    const png = made && existsSync(made) ? readdirSync(made).find((f) => f.endsWith('.png')) : undefined
    if (!png) throw new TutorError(`The picture was not made. ${/login|auth|401/i.test(err) ? 'Check that Codex is signed in on this Mac.' : /limit/i.test(out + err) ? 'Your ChatGPT image limit may be used up for now.' : 'Try again.'}`)
    mkdirSync(dir, { recursive: true })
    // A picture is about 2.5 MB as it arrives and a fifth of that as a JPEG.
    if (existsSync('/usr/bin/sips')) {
      const r = await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', join(made, png), '--out', join(dir, `${name}.jpg`)], '', 30_000)
      if (r.code === 0 && existsSync(join(dir, `${name}.jpg`))) {
        rmSync(join(made, png))
        return `${name}.jpg`
      }
    }
    copyFileSync(join(made, png), join(dir, `${name}.png`))
    return `${name}.png`
  }
}
