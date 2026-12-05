import { createClient } from '@supabase/supabase-js'

async function main() {
  const email = (process.argv[2] ?? process.env.ALLOWED_EMAIL ?? '').trim().toLowerCase()
  const password = process.argv[3] ?? ''
  if (!email || !password) {
    console.error('Usage: npx tsx --env-file=.env.local scripts/setup-user.ts <email> <password>')
    process.exit(1)
  }
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.')
    process.exit(1)
  }

  const supabaseUrl = process.env.SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY
  if (!supabaseUrl || !serviceRoleKey) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.')

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: existingList, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 100 })
  if (listErr) throw new Error(listErr.message)
  const existing = existingList.users.find((u) => (u.email ?? '').toLowerCase() === email)

  if (existing) {
    const { error } = await supabase.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
    })
    if (error) throw new Error(error.message)
    console.log(`Updated password for ${email} (${existing.id}).`)
  } else {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    })
    if (error) throw new Error(error.message)
    console.log(`Created confirmed user ${email} (${data.user?.id}).`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
