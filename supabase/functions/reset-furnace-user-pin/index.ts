// Edge Function: reset-furnace-user-pin
//
// Owner only. Sets a new random 6-digit PIN for an active login and returns it ONCE so the Owner
// can hand it over. PINs are never stored readably anywhere — only as the Auth password — which is
// why they cannot be "looked up", only reset. Each reset is logged in
// common.user_change_requests (action 'reset_pin', already approved): who reset whose PIN, when.
//
// Env (injected automatically by Supabase): SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function randomPin(): string {
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  return String(bytes[0] % 1_000_000).padStart(6, '0')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    if (!supabaseUrl || !anonKey || !serviceRoleKey) return json({ error: 'Function is missing Supabase env vars' }, 500)

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Missing Authorization header' }, 401)

    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } })
    const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

    const { data: callerData, error: callerError } = await callerClient.auth.getUser()
    if (callerError || !callerData.user) return json({ error: 'Not authenticated' }, 401)

    const { data: caller, error: callerProfileError } = await adminClient
      .schema('common')
      .from('users')
      .select('id, role, active')
      .eq('id', callerData.user.id)
      .maybeSingle()
    if (callerProfileError) return json({ error: callerProfileError.message }, 500)
    if (!caller || !caller.active || caller.role !== 'admin_owner') {
      return json({ error: 'Only the Owner can reset a PIN' }, 403)
    }

    const body = (await req.json()) as { userId?: string }
    if (!body.userId) return json({ error: 'userId is required' }, 400)

    const { data: target, error: targetError } = await adminClient
      .schema('common')
      .from('users')
      .select('id, username, active')
      .eq('id', body.userId)
      .maybeSingle()
    if (targetError) return json({ error: targetError.message }, 500)
    if (!target) return json({ error: 'Login not found' }, 404)
    if (!target.active) return json({ error: 'This login is revoked; its PIN cannot be reset' }, 409)

    const pin = randomPin()
    const { error: updateError } = await adminClient.auth.admin.updateUserById(target.id, { password: pin })
    if (updateError) return json({ error: updateError.message }, 400)

    const now = new Date().toISOString()
    const { error: logError } = await adminClient.schema('common').from('user_change_requests').insert({
      action: 'reset_pin',
      target_id: target.id,
      payload: { username: target.username },
      requested_by: caller.id,
      requested_at: now,
      status: 'approved',
      decided_by: caller.id,
      decided_at: now,
    })

    // The PIN is already changed: always return it, and say if the log entry failed.
    return json({ pin, username: target.username, logged: !logError, logError: logError?.message ?? null })
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
