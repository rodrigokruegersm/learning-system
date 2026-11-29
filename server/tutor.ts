import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

/** One question to the model, answered in a fixed shape. */
export type Ask = <S extends z.ZodType>(req: { system: string; prompt: string; schema: S; timeoutMs?: number }) => Promise<z.infer<S>>
export type Tutor = { mode: 'api' | 'claude-code' | 'none'; ask: Ask }

const MODEL = 'claude-opus-5-5'

export class TutorError extends Error {}

function viaApi(): Ask {
  const client = new Anthropic()
  return async ({ system, prompt, schema, timeoutMs }) => {
    try {
      const res = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: zodOutputFormat(schema) },
        system,
        messages: [{ role: 'user', content: prompt }],
      }, timeoutMs ? { timeout: timeoutMs } : undefined)
      if (res.stop_reason === 'refusal') throw new TutorError('The tutor declined that request.')
      if (res.parsed_output == null) throw new TutorError('The tutor gave an answer the app could not read. Try again.')
      return res.parsed_output as z.infer<typeof schema>
    } catch (e) {
      if (e instanceof TutorError) throw e
      if (e instanceof Anthropic.AuthenticationError) throw new TutorError('The Anthropic API key was not accepted.')
      if (e instanceof Anthropic.RateLimitError) throw new TutorError('The tutor is busy (rate limit). Try again in a minute.')
      if (e instanceof Anthropic.APIConnectionError) throw new TutorError('Could not reach the tutor. Check your connection.')
      if (e instanceof Anthropic.APIError) throw new TutorError(`The tutor returned an error (${e.status ?? 'unknown'}).`)
      throw e
    }
  }
}

function findClaude(): string | null {
  const dirs = [...(process.env.PATH ?? '').split(':'), join(homedir(), '.local/bin'), join(homedir(), '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const d of dirs) if (d && existsSync(join(d, 'claude'))) return join(d, 'claude')
  return null
}

/** Uses the Claude Code install on this Mac, so no API key is needed. */
function viaClaudeCode(bin: string): Ask {
  const cwd = join(tmpdir(), 'learning-system-tutor')
  mkdirSync(cwd, { recursive: true })
  return ({ system, prompt, schema, timeoutMs }) =>
    new Promise((resolve, reject) => {
      const { $schema: _draft, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>
      const args = ['-p', '--model', MODEL, '--output-format', 'json', '--system-prompt', system, '--tools', '', '--setting-sources', '', '--json-schema', JSON.stringify(jsonSchema)]
      const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      const timer = setTimeout(() => child.kill(), timeoutMs ?? 180_000)
      child.stdout.on('data', (d) => (out += d))
      child.stderr.on('data', (d) => (err += d))
      child.on('error', () => {
        clearTimeout(timer)
        reject(new TutorError('Could not start the tutor.'))
      })
      child.on('close', () => {
        clearTimeout(timer)
        try {
          const res = JSON.parse(out) as { is_error?: boolean; result?: string; structured_output?: unknown }
          if (res.is_error) throw new TutorError(`The tutor returned an error: ${String(res.result ?? '').slice(0, 200)}`)
          const parsed = schema.safeParse(res.structured_output ?? JSON.parse(res.result ?? ''))
          if (!parsed.success) throw new TutorError('The tutor gave an answer the app could not read. Try again.')
          resolve(parsed.data)
        } catch (e) {
          if (e instanceof TutorError) reject(e)
          else reject(new TutorError(`The tutor did not answer. ${err.trim().slice(0, 200) || 'Check that Claude Code is signed in on this Mac.'}`))
        }
      })
      child.stdin.end(prompt)
    })
}

export function makeTutor(): Tutor {
  if (process.env.ANTHROPIC_API_KEY) return { mode: 'api', ask: viaApi() }
  const bin = findClaude()
  if (bin) return { mode: 'claude-code', ask: viaClaudeCode(bin) }
  return {
    mode: 'none',
    ask: async () => {
      throw new TutorError('The tutor is not set up. Install Claude Code and sign in, or start the app with ANTHROPIC_API_KEY set.')
    },
  }
}
