// build-standings: rebuilds the public standings files for one event.
//
// Called by the database (request_standings_build) whenever a station is confirmed,
// a dispute is raised or settled, or a referee corrects a confirmed score.
// Writes to the public `standings` Storage bucket:
//   <event_id>/standings.json            overall, divisions, teams, Lewis Class
//   <event_id>/squads/<qr_token>.json    one per squad (personal scorecards)
//   clubs/<slug>/results.json            a club's finished events, for its own website: events with
//                                        publish_results on that are locked (see core/resultsFeed.ts)
//
// Body: {event_id} builds one event (then its club's results feed, when the event is in it);
// {event_id, purge: true} removes a deleted event's files; {org_id} rewrites one club's feed.
//
// Debounce: at most one build per event runs at a time, and builds run at most once
// every 10 seconds. Requests that arrive during a build are picked up before it exits.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  buildResultsFeed,
  buildSideGames,
  buildStandings,
  normalizeBranding,
  resultsEvent,
  RESULTS_FEED_MAX,
  type LineRound,
  type ResultsEvent,
  type ScoreRecord,
  type SideGameRaw,
  type StandingsFile,
} from '../_shared/core/index.ts';

const MIN_INTERVAL_MS = 10_000;
const MAX_ROUNDS = 6;
const PAGE = 1000;
/** Where the leaderboards the feed links to live. */
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://app.birdlinescoring.com').replace(/\/+$/, '');

type Row = Record<string, unknown>;

/** Reads every row for an event, 1,000 at a time, in a stable order. */
async function selectAll(
  client: SupabaseClient,
  table: string,
  columns: string,
  eventId: string,
  orderBy: string[] = ['id'],
  // deno-lint-ignore no-explicit-any
  extra?: (q: any) => any,
): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = client.from(table).select(columns).eq('event_id', eventId);
    for (const col of orderBy) q = q.order(col);
    q = q.range(from, from + PAGE - 1);
    if (extra) q = extra(q);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < PAGE) return out;
  }
}

/** Writes one event's files. Returns its standings, and its club when it's in that club's results feed. */
async function buildOnce(client: SupabaseClient, eventId: string): Promise<{ standings: StandingsFile; feedOrg: string | null }> {
  const { data: ev, error: evErr } = await client
    .from('events')
    .select('id, name, tie_break, lewis_groups, team_best_n, adult_name_format, branding, team_mode, org_id, kind, status, publish_results')
    .eq('id', eventId)
    .single();
  if (evErr || !ev) throw new Error(`event: ${evErr?.message ?? 'not found'}`);

  const [stations, courses, divisions, teams, shooters, squads, scores, confirmations, disputes, lineRounds, lineShooters] = await Promise.all([
    selectAll(client, 'stations', 'id, number, name, target_count, course_id', eventId),
    selectAll(client, 'courses', 'id, name, game_type, sort_order, one_scorer, reentry, counts_overall', eventId),
    selectAll(client, 'divisions', 'id, name, sort_order, awards_depth', eventId),
    selectAll(client, 'teams', 'id, name', eventId),
    selectAll(client, 'shooters', 'id, first_name, last_name, is_minor, division_id, team_id, withdrawn_at', eventId),
    selectAll(client, 'squads', 'id, number, is_practice, qr_token, team_id', eventId),
    selectAll(client, 'score_events', 'id, shooter_id, station_id, target_no, result, kind, server_ts, supersedes_id', eventId, ['id'], (q) =>
      q.in('kind', ['official', 'paper']),
    ),
    selectAll(client, 'station_confirmations', 'squad_id, station_id, status', eventId, ['squad_id', 'station_id']),
    selectAll(client, 'disputes', 'id, shooter_id, station_id, resolved_at', eventId),
    selectAll(client, 'line_rounds', 'id, course_id, status, started_at', eventId, ['id'], (q) => q.neq('status', 'void')),
    selectAll(client, 'line_round_shooters', 'round_id, shooter_id, start_stand, left_line, marks', eventId, ['round_id', 'shooter_id']),
  ]);

  // squad_members has no event_id, so fetch it through the event's squads.
  const members: Row[] = [];
  const realSquads = squads.filter((s) => !s.is_practice);
  const squadIds = realSquads.map((s) => s.id as string);
  if (squadIds.length) {
    for (let i = 0; i < squadIds.length; i += 200) {
      const { data, error } = await client
        .from('squad_members')
        .select('squad_id, shooter_id, shoot_order')
        .in('squad_id', squadIds.slice(i, i + 200));
      if (error) throw new Error(`squad_members: ${error.message}`);
      members.push(...((data ?? []) as Row[]));
    }
  }
  const squadOf = new Map(members.map((m) => [m.shooter_id as string, m.squad_id as string]));

  // 5-Stand rounds scored by one person. Anyone registered can shoot them, in a squad or not;
  // the practice squad (phone checks) never counts.
  const practiceShooters = new Set<string>();
  const practiceIds = squads.filter((s) => s.is_practice).map((s) => s.id as string);
  if (practiceIds.length && lineRounds.length) {
    const { data, error } = await client.from('squad_members').select('shooter_id').in('squad_id', practiceIds);
    if (error) throw new Error(`practice squad: ${error.message}`);
    for (const m of data ?? []) practiceShooters.add(m.shooter_id as string);
  }
  const rounds: LineRound[] = lineRounds.map((r) => ({
    id: r.id as string,
    gameId: r.course_id as string,
    status: r.status as LineRound['status'],
    startedAt: r.started_at as string,
    shooters: lineShooters
      .filter((s) => s.round_id === r.id && !practiceShooters.has(s.shooter_id as string))
      .map((s) => ({ id: s.shooter_id as string, stand: s.start_stand as number, left: s.left_line === true, marks: (s.marks ?? {}) as Record<string, string> })),
  }));
  const shotRounds = new Set(rounds.flatMap((r) => r.shooters.map((s) => s.id)));

  // Teams: none when team scoring is off; only teams with someone in a squad; when each squad is
  // a team, labelled "Orange Crush · Squad 3".
  const teamMode = (ev.team_mode as string | null) ?? 'separate';
  const squadOfTeam = new Map(realSquads.filter((q) => q.team_id).map((q) => [q.team_id as string, q]));
  const teamName = new Map(teams.map((t) => [t.id as string, t.name as string]));
  const usedTeams = new Set(shooters.filter((s) => squadOf.has(s.id as string) && s.team_id).map((s) => s.team_id as string));
  const boardTeams =
    teamMode === 'none'
      ? []
      : teams
          .filter((t) => usedTeams.has(t.id as string))
          .map((t) => {
            const q = teamMode === 'squads' ? squadOfTeam.get(t.id as string) : undefined;
            return { id: t.id as string, name: q ? `${t.name} · Squad ${q.number}` : (t.name as string) };
          });

  const output = buildStandings({
    event: {
      id: ev.id,
      name: ev.name,
      tieBreak: ev.tie_break,
      lewisGroups: ev.lewis_groups,
      teamBestN: ev.team_best_n,
      adultNameFormat: ev.adult_name_format,
      branding: normalizeBranding(ev.branding, ev.name),
    },
    stations: stations.map((s) => ({
      id: s.id as string, number: s.number as number, name: s.name as string, targetCount: s.target_count as number, gameId: s.course_id as string,
    })),
    games: courses.map((c) => ({ id: c.id as string, name: c.name as string, gameType: (c.game_type as string | null) ?? null, sortOrder: c.sort_order as number,
      oneScorer: c.one_scorer === true, reentry: c.reentry === true, countsOverall: c.counts_overall !== false })),
    lineRounds: rounds,
    divisions: divisions.map((d) => ({ id: d.id as string, name: d.name as string, sortOrder: d.sort_order as number, awardsDepth: d.awards_depth as number })),
    teams: boardTeams,
    // Only shooters in a real (non-practice) squad appear on the boards, plus anyone who shot a one-scorer round.
    shooters: shooters
      .filter((s) => squadOf.has(s.id as string) || shotRounds.has(s.id as string))
      .map((s) => ({
        id: s.id as string,
        firstName: s.first_name as string,
        lastName: s.last_name as string,
        isMinor: s.is_minor as boolean,
        divisionId: (s.division_id as string | null) ?? null,
        teamId: teamMode === 'none' ? null : ((s.team_id as string | null) ?? null),
        squadId: squadOf.get(s.id as string) ?? null,
        withdrawn: s.withdrawn_at != null,
        gameOnly: !squadOf.has(s.id as string),
      })),
    squads: realSquads.map((q) => ({
      id: q.id as string,
      number: q.number as number,
      teamName: teamMode === 'squads' && q.team_id ? teamName.get(q.team_id as string) ?? null : null,
      shooterIds: members
        .filter((m) => m.squad_id === q.id)
        .sort((a, b) => (a.shoot_order as number) - (b.shoot_order as number))
        .map((m) => m.shooter_id as string),
    })),
    scores: scores.map(
      (r): ScoreRecord => ({
        id: r.id as string,
        shooterId: r.shooter_id as string,
        stationId: r.station_id as string,
        targetNo: r.target_no as number,
        result: r.result as 'hit' | 'miss',
        kind: r.kind as 'official' | 'paper',
        serverTs: r.server_ts as string,
        supersedesId: (r.supersedes_id as string | null) ?? null,
      }),
    ),
    confirmations: confirmations.map((c) => ({
      squadId: c.squad_id as string,
      stationId: c.station_id as string,
      status: c.status as 'confirmed' | 'disputed' | 'resolved',
    })),
    disputes: disputes.map((d) => ({ id: d.id as string, shooterId: d.shooter_id as string, stationId: d.station_id as string, open: d.resolved_at === null })),
  });

  // Side games: public-safe data only (no money, no tries).
  const { data: side, error: sideErr } = await client.rpc('side_games_board', { p_event: eventId });
  if (sideErr) throw new Error(`side games: ${sideErr.message}`);
  const sideGames = buildSideGames((side ?? []) as SideGameRaw[]);
  if (sideGames.length) output.standings.sideGames = sideGames;

  const bucket = client.storage.from('standings');
  const put = async (path: string, body: unknown) => {
    const { error } = await bucket.upload(path, new Blob([JSON.stringify(body)], { type: 'application/json' }), {
      upsert: true,
      cacheControl: '10',
      contentType: 'application/json',
    });
    if (error) throw new Error(`upload ${path}: ${error.message}`);
  };

  await put(`${eventId}/standings.json`, output.standings);
  const tokenOf = new Map(realSquads.map((q) => [q.id as string, q.qr_token as string]));
  await Promise.all(
    [...output.squads.entries()].map(([squadId, file]) => put(`${eventId}/squads/${tokenOf.get(squadId)}.json`, file)),
  );
  const inFeed = ev.org_id && ev.kind === 'event' && ev.status === 'locked' && ev.publish_results;
  return { standings: output.standings, feedOrg: inFeed ? (ev.org_id as string) : null };
}

/**
 * Rewrites a club's results feed from its events' standings files. `fresh` is a file just written,
 * used instead of reading it back (storage may still serve the one before it for a few seconds).
 */
async function buildFeed(client: SupabaseClient, orgId: string, fresh?: StandingsFile) {
  const { data: org, error: orgErr } = await client.from('organizations').select('name, slug').eq('id', orgId).maybeSingle();
  if (orgErr) throw new Error(`organization: ${orgErr.message}`);
  if (!org) return;
  const bucket = client.storage.from('standings');
  const list = async (): Promise<Row[]> => {
    const { data, error } = await client
      .from('events')
      .select('id, name, event_date, venue, public_slug')
      .eq('org_id', orgId)
      .eq('kind', 'event')
      .eq('status', 'locked')
      .eq('publish_results', true)
      .is('deleted_at', null)
      .order('event_date', { ascending: false, nullsFirst: false })
      .limit(RESULTS_FEED_MAX);
    if (error) throw new Error(`feed events: ${error.message}`);
    return (data ?? []) as Row[];
  };

  let events = await list();
  // Two events finishing together each write the feed: check that nothing changed while writing.
  for (let tries = 0; tries < 3; tries++) {
    const entries: ResultsEvent[] = [];
    for (const e of events) {
      const id = e.id as string;
      let standings = fresh?.eventId === id ? fresh : null;
      if (!standings) {
        const { data } = await bucket.download(`${id}/standings.json`);
        if (data) standings = JSON.parse(await data.text()) as StandingsFile;
      }
      const entry = standings && resultsEvent(
        { id, name: e.name as string, date: e.event_date as string | null, venue: e.venue as string | null, slug: e.public_slug as string | null },
        standings,
        APP_URL,
      );
      if (entry) entries.push(entry);
    }
    const body = JSON.stringify(buildResultsFeed({ name: org.name as string, slug: org.slug as string }, entries));
    const { error } = await bucket.upload(`clubs/${org.slug}/results.json`, new Blob([body], { type: 'application/json' }), {
      upsert: true,
      cacheControl: '60',
      contentType: 'application/json',
    });
    if (error) throw new Error(`upload feed: ${error.message}`);
    const now = await list();
    if (JSON.stringify(now) === JSON.stringify(events)) return;
    events = now;
  }
}

/**
 * Only the database may ask for a build. It sends the shared secret it keeps in
 * private.settings. If STANDINGS_SECRET is set (local development) compare with that;
 * otherwise ask the database, so the secret never has to be copied anywhere.
 */
async function callerAllowed(client: SupabaseClient, provided: string): Promise<boolean> {
  if (!provided) return false;
  const local = Deno.env.get('STANDINGS_SECRET');
  if (local) return provided === local;
  const { data, error } = await client.rpc('check_standings_secret', { p_secret: provided });
  return !error && data === true;
}

/** Removes every file under `<prefix>/` in a bucket (folders included). Returns how many. */
async function removeFolder(client: SupabaseClient, bucket: string, prefix: string): Promise<number> {
  const store = client.storage.from(bucket);
  let removed = 0;
  for (;;) {
    const { data, error } = await store.list(prefix, { limit: 1000 });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    if (!data?.length) return removed;
    const files = data.filter((f) => f.id).map((f) => `${prefix}/${f.name}`);
    for (const dir of data.filter((f) => !f.id)) removed += await removeFolder(client, bucket, `${prefix}/${dir.name}`);
    if (!files.length) return removed;
    const { error: rmErr } = await store.remove(files);
    if (rmErr) throw new Error(`remove ${bucket}/${prefix}: ${rmErr.message}`);
    removed += files.length;
    if (data.length < 1000) return removed;
  }
}

/**
 * Deleted events: an event in Trash loses its public standings files (restoring rebuilds
 * them); an event removed for good (purge) also loses its uploaded logo.
 * Returns a response when the event is gone or in Trash, else null (build as usual).
 */
async function cleanUpIfDeleted(client: SupabaseClient, eventId: string, purge: boolean): Promise<Response | null> {
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return new Response('bad event_id', { status: 400 });
  const { data: ev, error } = await client.from('events').select('id, deleted_at').eq('id', eventId).maybeSingle();
  if (error) return new Response(error.message, { status: 500 });
  if (ev && !ev.deleted_at) return purge ? new Response('event still exists', { status: 409 }) : null;
  try {
    let n = await removeFolder(client, 'standings', eventId);
    if (!ev) n += await removeFolder(client, 'branding', eventId);
    if (ev) await client.from('standings_builds').update({ building_since: null }).eq('event_id', eventId);
    return new Response(`removed ${n} files`, { status: 200 });
  } catch (err) {
    return new Response(String(err instanceof Error ? err.message : err), { status: 500 });
  }
}

Deno.serve(async (req) => {
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  if (!(await callerAllowed(client, req.headers.get('x-standings-secret') ?? ''))) {
    return new Response('forbidden', { status: 403 });
  }
  const { event_id: eventId, purge, org_id: orgId } = (await req.json().catch(() => ({}))) as { event_id?: string; purge?: boolean; org_id?: string };
  if (orgId && !eventId) {
    if (!/^[0-9a-f-]{36}$/i.test(orgId)) return new Response('bad org_id', { status: 400 });
    try {
      await buildFeed(client, orgId);
      return new Response('feed ok', { status: 200 });
    } catch (err) {
      return new Response(String(err instanceof Error ? err.message : err), { status: 500 });
    }
  }
  if (!eventId) return new Response('event_id required', { status: 400 });
  const cleaned = await cleanUpIfDeleted(client, eventId, purge === true);
  if (cleaned) return cleaned;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    // Claim the build lock for this event (stale after 60 seconds).
    const staleBefore = new Date(Date.now() - 60_000).toISOString();
    const startedAt = new Date();
    const { data: claimed, error: claimErr } = await client
      .from('standings_builds')
      .update({ building_since: startedAt.toISOString() })
      .eq('event_id', eventId)
      .or(`building_since.is.null,building_since.lt.${staleBefore}`)
      .select('requested_at, built_at');
    if (claimErr) return new Response(claimErr.message, { status: 500 });
    if (!claimed?.length) return new Response('build already running', { status: 202 });

    // Keep at least MIN_INTERVAL_MS between builds.
    const lastBuilt = claimed[0]!.built_at ? Date.parse(claimed[0]!.built_at as string) : 0;
    const wait = lastBuilt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const buildStart = new Date();

    try {
      const { standings, feedOrg } = await buildOnce(client, eventId);
      if (feedOrg) await buildFeed(client, feedOrg, standings);
    } catch (err) {
      await client.from('standings_builds').update({ building_since: null }).eq('event_id', eventId);
      return new Response(String(err instanceof Error ? err.message : err), { status: 500 });
    }

    const { data: after } = await client
      .from('standings_builds')
      .update({ building_since: null, built_at: new Date().toISOString() })
      .eq('event_id', eventId)
      .select('requested_at')
      .single();

    // Another change arrived while we were building: go round again.
    if (!after || Date.parse(after.requested_at as string) <= buildStart.getTime()) {
      return new Response('ok', { status: 200 });
    }
  }
  return new Response('ok (more changes pending; next request will rebuild)', { status: 200 });
});
