import type { AdminApi } from '../admin/adminApi.ts';
import { createDemoAdminApi } from '../admin/demoAdminApi.ts';
import { createSupabaseAdminApi } from '../admin/supabaseAdminApi.ts';
import type { ScoringApi } from './api.ts';
import { createDemoApi } from './demoApi.ts';
import { createSupabaseApi } from './supabaseApi.ts';
import type { PracticeApi } from '../practice/practiceApi.ts';
import { createDemoPracticeApi } from '../practice/demoPracticeApi.ts';
import { createSupabasePracticeApi } from '../practice/supabasePracticeApi.ts';

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';
/** Event whose standings the public boards show. */
export const PUBLIC_EVENT_ID = (import.meta.env.VITE_PUBLIC_EVENT_ID as string | undefined) ?? '';
export const APP_VERSION = '0.1.0';

export const isDemo = !SUPABASE_URL || !SUPABASE_ANON_KEY;

let api: ScoringApi | null = null;
export function getApi(): ScoringApi {
  api ??= isDemo ? createDemoApi() : createSupabaseApi(SUPABASE_URL, SUPABASE_ANON_KEY);
  return api;
}

/** Public URL of a cached standings file in the `standings` Storage bucket. */
export function standingsUrl(eventId: string | null, path: string): string | null {
  if (isDemo || !eventId) return null;
  return `${SUPABASE_URL}/storage/v1/object/public/standings/${eventId}/${path}`;
}


let adminApi: AdminApi | null = null;
export function getAdminApi(): AdminApi {
  adminApi ??= isDemo ? createDemoAdminApi() : createSupabaseAdminApi(SUPABASE_URL, SUPABASE_ANON_KEY);
  return adminApi;
}

let practiceApi: PracticeApi | null = null;
export function getPracticeApi(): PracticeApi {
  practiceApi ??= isDemo ? createDemoPracticeApi(getApi().transport) : createSupabasePracticeApi(SUPABASE_URL, SUPABASE_ANON_KEY);
  return practiceApi;
}
