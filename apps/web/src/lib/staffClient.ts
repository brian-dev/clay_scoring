import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * One signed-in client for organizers and coaches (the organizer console and the practice
 * tracker share it), kept apart from the volunteer scorers' anonymous session so a phone
 * can be both.
 */
let client: SupabaseClient | null = null;
export function getStaffClient(url: string, anonKey: string): SupabaseClient {
  client ??= createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'cs.admin.auth' },
  });
  return client;
}
