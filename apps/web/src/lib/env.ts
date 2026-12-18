import type { AdminApi } from '../admin/adminApi.ts';
import { createDemoAdminApi } from '../admin/demoAdminApi.ts';
import { createSupabaseAdminApi } from '../admin/supabaseAdminApi.ts';
import type { ScoringApi } from './api.ts';
import { createDemoApi } from './demoApi.ts';
import { createSupabaseApi } from './supabaseApi.ts';
import type { PracticeApi } from '../practice/practiceApi.ts';
import { createDemoPracticeApi } from '../practice/demoPracticeApi.ts';
import { createSupabasePracticeApi } from '../practice/supabasePracticeApi.ts';
import type { SideGamesApi } from '../side/sideApi.ts';
import type { AccountApi } from '../account/accountApi.ts';
import { createDemoAccountApi } from '../account/demoAccountApi.ts';
import { createSupabaseAccountApi } from '../account/supabaseAccountApi.ts';
import { createDemoSideApi, type DemoRosterShooter } from '../side/demoSideApi.ts';
import { createSupabaseSideApi } from '../side/supabaseSideApi.ts';
import { getStaffClient } from './staffClient.ts';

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
  practiceApi ??= isDemo
    ? createDemoPracticeApi(getApi().transport, {
        mine: async () => (await getAccountApi().myAccount())?.orgs ?? [],
        all: async () => (await getAccountApi().adminOverview()).orgs,
      })
    : createSupabasePracticeApi(SUPABASE_URL, SUPABASE_ANON_KEY);
  return practiceApi;
}

// Demo rosters for side games: the demo event's shooters, or a practice's.
async function demoRoster(eventId: string): Promise<DemoRosterShooter[]> {
  if (eventId === 'demo-event') {
    const setup = await getAdminApi().loadSetup(eventId);
    return [...setup.squads.filter((q) => !q.isPractice).flatMap((q) => q.members), ...setup.unsquadded]
      .filter((m) => !m.withdrawn)
      .map((m) => ({ id: m.shooterId, name: `${m.firstName} ${m.lastName}`.trim() }));
  }
  const p = await getPracticeApi().loadPractice(eventId);
  return p.squads.flatMap((q) => q.shooters).map((s) => ({
    id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), memberId: s.memberId, practice: { id: p.id, date: p.date },
  }));
}
async function demoPracticeRosters(club: string): Promise<DemoRosterShooter[]> {
  const org = (await getPracticeApi().access()).clubs.find((c) => c.slug === club);
  const list = org ? await getPracticeApi().listPractices(org.id) : [];
  const all = await Promise.all(list.filter((p) => !p.deletedAt).map((p) => demoRoster(p.id).catch(() => [])));
  return all.flat();
}

let staffSide: SideGamesApi | null = null;
/** Side games for organizers and coaches (signed in). */
export function getStaffSideApi(): SideGamesApi {
  staffSide ??= isDemo
    ? createDemoSideApi({ organizer: () => true, roster: demoRoster, practiceRosters: demoPracticeRosters })
    : createSupabaseSideApi(getStaffClient(SUPABASE_URL, SUPABASE_ANON_KEY));
  return staffSide;
}

let scorerSide: SideGamesApi | null = null;
/** Side games for volunteers who joined with the event code and PIN. */
export function getScorerSideApi(): SideGamesApi {
  scorerSide ??= isDemo ? createDemoSideApi({ organizer: () => false, roster: demoRoster }) : getApi().sideGames();
  return scorerSide;
}

let accountApi: AccountApi | null = null;
/** Accounts, organizations and invites (organizers' and coaches' sign-in). */
export function getAccountApi(): AccountApi {
  accountApi ??= isDemo
    ? createDemoAccountApi(async () => !!(await getAdminApi().currentUser()))
    : createSupabaseAccountApi(getStaffClient(SUPABASE_URL, SUPABASE_ANON_KEY));
  return accountApi;
}
