-- Side games (decided by Brian, Dec 17, 2026): optional games people join as they want, beside an
-- event or a practice (flurry, long bird, knockout, chips...). Not tied to the event's squads or
-- course, and never part of High Overall, divisions, teams or Lewis Class.
--
--   count        targets broken per try (flurry and any hit/miss game); best try ranks
--   distance     long bird: each try records the distance of a break (or none); farthest break ranks
--   elimination  knockout, chips: rounds; the scorer marks who is out; each round is its own result
--
-- Anyone can play: a registered shooter or a walk-up (first and last name). Count games can take a
-- group (a team or any group that walks up). Re-entries are allowed; only the best try counts.
-- Money taken and the number of tries are for organizers only (coaches at practice): they never
-- appear in public data. All access goes through the functions below; the tables have no policies.

create table public.side_games (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  kind text not null check (kind in ('count', 'distance', 'elimination')),
  -- Which preset it started from: flurry, long_bird, knockout, chips, custom. Labels only.
  preset text not null default 'custom' check (preset in ('flurry', 'long_bird', 'knockout', 'chips', 'custom')),
  -- count: who can enter.
  entry_type text not null default 'individual' check (entry_type in ('individual', 'group', 'either')),
  -- count: targets per try (null = not fixed).
  targets int check (targets is null or targets between 1 and 500),
  -- distance: how the distance is decided (still to settle; see docs). measured = the scorer records
  -- the yards of each break; step_back = shooters move back each round and the farthest yardage
  -- broken counts.
  distance_rule text not null default 'measured' check (distance_rule in ('measured', 'step_back')),
  -- elimination: strikes before a player is out (1 = out on the first).
  strikes int not null default 1 check (strikes between 1 and 5),
  status text not null default 'open' check (status in ('open', 'closed')),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create unique index side_games_name_once on public.side_games (event_id, lower(name));
create index side_games_event_idx on public.side_games (event_id);

-- Who plays: one row per person or group per game (re-entries are more tries for the same row).
create table public.side_game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.side_games on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  shooter_id uuid references public.shooters on delete set null,
  member_id uuid references public.club_members on delete set null,
  first_name text not null default '',
  last_name text not null default '',
  group_name text,
  group_members text[] not null default '{}',
  created_at timestamptz not null default now(),
  check (group_name is not null or length(trim(first_name)) > 0)
);
create index side_game_players_game_idx on public.side_game_players (game_id);
create unique index side_game_players_shooter_once on public.side_game_players (game_id, shooter_id) where shooter_id is not null;

-- Count and distance tries. score: count = targets broken; distance = yards of the break (null = no break).
create table public.side_game_tries (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.side_games on delete cascade,
  player_id uuid not null references public.side_game_players on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  score numeric(6, 1) check (score is null or score >= 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index side_game_tries_player_idx on public.side_game_tries (player_id);

-- Money taken. Organizers only.
create table public.side_game_payments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.side_games on delete cascade,
  player_id uuid references public.side_game_players on delete set null,
  event_id uuid not null references public.events on delete cascade,
  amount numeric(8, 2) not null check (amount >= 0 and amount <= 10000),
  method text not null default 'cash' check (method in ('cash', 'card', 'other')),
  note text check (note is null or length(note) <= 200),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index side_game_payments_game_idx on public.side_game_payments (game_id);

-- Elimination rounds.
create table public.side_game_rounds (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.side_games on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  round_no int not null,
  status text not null default 'running' check (status in ('running', 'done')),
  -- What was marked, newest last, so the scorer can undo: [{"player": id, "out": bool}]
  log jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (game_id, round_no)
);
create table public.side_game_round_players (
  round_id uuid not null references public.side_game_rounds on delete cascade,
  player_id uuid not null references public.side_game_players on delete cascade,
  line_order int not null,
  strikes int not null default 0,
  -- 1 = first out. Null while still in. The winner keeps null.
  out_order int,
  primary key (round_id, player_id)
);

alter table public.side_games enable row level security;
alter table public.side_game_players enable row level security;
alter table public.side_game_tries enable row level security;
alter table public.side_game_payments enable row level security;
alter table public.side_game_rounds enable row level security;
alter table public.side_game_round_players enable row level security;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The game, if the caller may run it (event staff, or coaches at practice) and the event is open.
create or replace function public.side_game_for_staff(p_game uuid, p_need_open boolean default true)
returns public.side_games language plpgsql stable security definer set search_path = public as $$
declare
  g public.side_games;
  e public.events;
begin
  select * into g from public.side_games where id = p_game;
  if g.id is null or not public.is_staff(g.event_id) then
    raise exception 'Only the people running this event can do that.' using errcode = '42501';
  end if;
  select * into e from public.events where id = g.event_id;
  if e.deleted_at is not null then
    raise exception 'This event was deleted.' using errcode = '42501';
  end if;
  if e.archived_at is not null then
    raise exception 'This event is archived. An organizer can restore it.' using errcode = '42501';
  end if;
  if p_need_open and g.status <> 'open' then
    raise exception '% is closed. An organizer can reopen it.', g.name using errcode = '22023';
  end if;
  return g;
end;
$$;

create or replace function public.side_game_for_admin(p_game uuid)
returns public.side_games language plpgsql stable security definer set search_path = public as $$
declare
  g public.side_games;
begin
  select * into g from public.side_games where id = p_game;
  if g.id is null or not public.is_admin(g.event_id) then
    raise exception 'Only the people who run this event can do that.' using errcode = '42501';
  end if;
  return g;
end;
$$;

create or replace function public.side_player_name(p public.side_game_players)
returns text language sql immutable as $$
  select coalesce(nullif(trim(p.group_name), ''), trim(regexp_replace(trim(p.first_name) || ' ' || trim(p.last_name), '\s+', ' ', 'g')));
$$;

-- Everything about an event's side games. Public-safe unless p_private (money and tries).
create or replace function public.side_games_data(p_event uuid, p_private boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  -- Nulls are left out (so organizer-only keys are absent for everyone else).
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', g.id, 'name', g.name, 'kind', g.kind, 'preset', g.preset, 'entry_type', g.entry_type,
    'targets', g.targets, 'distance_rule', g.distance_rule, 'strikes', g.strikes, 'status', g.status,
    'players', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', p.id, 'name', public.side_player_name(p), 'is_group', p.group_name is not null,
        'members', case when p.group_name is not null then to_jsonb(p.group_members) end,
        'shooter_id', p.shooter_id, 'member_id', case when p_private then p.member_id end,
        'best', (select max(t.score) from public.side_game_tries t where t.player_id = p.id),
        'played', (exists (select 1 from public.side_game_tries t where t.player_id = p.id)),
        'tries', case when p_private then (select count(*) from public.side_game_tries t where t.player_id = p.id) end,
        'paid', case when p_private then (select coalesce(sum(m.amount), 0) from public.side_game_payments m where m.player_id = p.id) end
      )) order by p.created_at)
      from public.side_game_players p where p.game_id = g.id), '[]'::jsonb),
    'rounds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'no', r.round_no, 'status', r.status, 'undo', jsonb_array_length(r.log) > 0,
        'players', (select jsonb_agg(jsonb_build_object('player', rp.player_id, 'line', rp.line_order, 'strikes', rp.strikes, 'out', rp.out_order) order by rp.line_order)
                    from public.side_game_round_players rp where rp.round_id = r.id)) order by r.round_no)
      from public.side_game_rounds r where r.game_id = g.id), '[]'::jsonb),
    'try_log', case when p_private then coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'player', t.player_id, 'score', t.score, 'at', t.created_at) order by t.created_at)
      from public.side_game_tries t where t.game_id = g.id), '[]'::jsonb) end,
    'payments', case when p_private then coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'player', m.player_id, 'amount', m.amount, 'method', m.method, 'note', m.note, 'at', m.created_at) order by m.created_at)
      from public.side_game_payments m where m.game_id = g.id), '[]'::jsonb) end
  )) order by g.sort_order, g.created_at), '[]'::jsonb)
  from public.side_games g where g.event_id = p_event;
$$;

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

-- For the side-game screens. Organizers (coaches at practice) also get money and tries.
create or replace function public.side_games_state(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff(p_event) then
    raise exception 'Only the people running this event can see that.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'organizer', public.is_admin(p_event),
    'games', public.side_games_data(p_event, public.is_admin(p_event)),
    -- Registered shooters to pick from (names only).
    'roster', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', trim(regexp_replace(trim(s.first_name) || ' ' || trim(s.last_name), '\s+', ' ', 'g')))
                       order by lower(s.first_name), lower(s.last_name))
      from public.shooters s where s.event_id = p_event and s.withdrawn_at is null), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Setting up (organizers; coaches at practice)
-- ---------------------------------------------------------------------------

create or replace function public.save_side_game(p_event uuid, p_game uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_game;
  v_name text := trim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g'));
  v_kind text := coalesce(p ->> 'kind', 'count');
  v_old public.side_games;
begin
  perform public.require_event_editor(p_event);
  if v_name = '' then
    raise exception 'Give the game a name.' using errcode = '22023';
  end if;
  if length(v_name) > 40 then
    raise exception 'Game names can be up to 40 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.side_games g where g.event_id = p_event and lower(g.name) = lower(v_name) and g.id is distinct from p_game) then
    raise exception 'There''s already a side game called %.', v_name using errcode = '22023';
  end if;
  if v_kind not in ('count', 'distance', 'elimination') then
    raise exception 'Unknown kind of game.' using errcode = '22023';
  end if;

  if p_game is null then
    insert into public.side_games (event_id, name, kind, preset, entry_type, targets, distance_rule, strikes, sort_order)
    values (p_event, v_name, v_kind, coalesce(p ->> 'preset', 'custom'),
            case when v_kind = 'count' then coalesce(p ->> 'entry_type', 'individual') else 'individual' end,
            case when v_kind = 'count' then nullif(p ->> 'targets', '')::int end,
            coalesce(p ->> 'distance_rule', 'measured'),
            coalesce(nullif(p ->> 'strikes', '')::int, 1),
            coalesce((select max(sort_order) + 1 from public.side_games where event_id = p_event), 0))
    returning id into v_id;
  else
    select * into v_old from public.side_games where id = p_game and event_id = p_event;
    if v_old.id is null then
      raise exception 'That side game no longer exists.' using errcode = '22023';
    end if;
    if v_old.kind <> v_kind and (exists (select 1 from public.side_game_tries where game_id = p_game)
                                 or exists (select 1 from public.side_game_rounds where game_id = p_game)) then
      raise exception 'Scores are already in, so the kind of game can''t change.' using errcode = '22023';
    end if;
    update public.side_games set
      name = v_name, kind = v_kind, preset = coalesce(p ->> 'preset', preset),
      entry_type = case when v_kind = 'count' then coalesce(p ->> 'entry_type', entry_type) else 'individual' end,
      targets = case when v_kind = 'count' then nullif(p ->> 'targets', '')::int end,
      distance_rule = coalesce(p ->> 'distance_rule', distance_rule),
      strikes = coalesce(nullif(p ->> 'strikes', '')::int, strikes)
    where id = p_game;
  end if;
  perform public.request_standings_build(p_event);
  return v_id;
end;
$$;

create or replace function public.set_side_game_status(p_game uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_admin(p_game);
begin
  if p_status not in ('open', 'closed') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  if p_status = 'closed' and exists (select 1 from public.side_game_rounds where game_id = p_game and status = 'running') then
    raise exception 'Finish or delete the round in progress first.' using errcode = '22023';
  end if;
  update public.side_games set status = p_status where id = p_game;
  perform public.request_standings_build(g.event_id);
end;
$$;

create or replace function public.delete_side_game(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_admin(p_game);
begin
  delete from public.side_games where id = p_game;
  perform public.request_standings_build(g.event_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Playing (anyone running the event: scorers, organizers, coaches at practice)
-- ---------------------------------------------------------------------------

-- Adds a player, or returns the one already entered (same registered shooter, same name or group).
-- p: {shooter_id} | {first_name, last_name} | {group_name, members: [names]}
create or replace function public.add_side_player(p_game uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_staff(p_game);
  s public.shooters;
  v_id uuid;
  v_first text := trim(regexp_replace(coalesce(p ->> 'first_name', ''), '\s+', ' ', 'g'));
  v_last text := trim(regexp_replace(coalesce(p ->> 'last_name', ''), '\s+', ' ', 'g'));
  v_group text := nullif(trim(regexp_replace(coalesce(p ->> 'group_name', ''), '\s+', ' ', 'g')), '');
  v_members text[];
begin
  if nullif(p ->> 'shooter_id', '') is not null then
    select * into s from public.shooters where id = (p ->> 'shooter_id')::uuid and event_id = g.event_id;
    if s.id is null then
      raise exception 'That shooter isn''t registered for this event.' using errcode = '22023';
    end if;
    select id into v_id from public.side_game_players where game_id = p_game and shooter_id = s.id;
    if v_id is null then
      insert into public.side_game_players (game_id, event_id, shooter_id, member_id, first_name, last_name)
      values (p_game, g.event_id, s.id, s.member_id, s.first_name, s.last_name) returning id into v_id;
    end if;
  elsif v_group is not null then
    if g.kind <> 'count' or g.entry_type = 'individual' then
      raise exception '% is for individuals only.', g.name using errcode = '22023';
    end if;
    if length(v_group) > 40 then
      raise exception 'Group names can be up to 40 characters.' using errcode = '22023';
    end if;
    select coalesce(array_agg(x) filter (where x <> ''), '{}') into v_members
    from (select trim(regexp_replace(m, '\s+', ' ', 'g')) as x from jsonb_array_elements_text(coalesce(p -> 'members', '[]'::jsonb)) m) q;
    select id into v_id from public.side_game_players where game_id = p_game and lower(group_name) = lower(v_group);
    if v_id is null then
      insert into public.side_game_players (game_id, event_id, group_name, group_members)
      values (p_game, g.event_id, v_group, v_members) returning id into v_id;
    elsif cardinality(v_members) > 0 then
      update public.side_game_players set group_members = v_members where id = v_id;
    end if;
  else
    if v_first = '' then
      raise exception 'Enter a first name.' using errcode = '22023';
    end if;
    if length(v_first) > 40 or length(v_last) > 40 then
      raise exception 'Names can be up to 40 characters.' using errcode = '22023';
    end if;
    if g.kind = 'count' and g.entry_type = 'group' then
      raise exception '% is for groups. Enter a group name.', g.name using errcode = '22023';
    end if;
    -- A registered shooter typed by name is the same person.
    select * into s from public.shooters sh where sh.event_id = g.event_id
      and lower(sh.first_name) = lower(v_first) and lower(sh.last_name) = lower(v_last) limit 1;
    if s.id is not null then
      return public.add_side_player(p_game, jsonb_build_object('shooter_id', s.id));
    end if;
    select id into v_id from public.side_game_players
    where game_id = p_game and group_name is null and shooter_id is null
      and lower(first_name) = lower(v_first) and lower(last_name) = lower(v_last);
    if v_id is null then
      insert into public.side_game_players (game_id, event_id, first_name, last_name)
      values (p_game, g.event_id, v_first, v_last) returning id into v_id;
    end if;
  end if;
  return v_id;
end;
$$;

-- Money taken for a game (optional, organizers see it).
create or replace function public.record_side_payment(p_game uuid, p_player uuid, p_amount numeric, p_method text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_staff(p_game, false);
  v_id uuid;
begin
  if p_amount is null or p_amount < 0 or p_amount > 10000 then
    raise exception 'Enter an amount from 0 to 10,000.' using errcode = '22023';
  end if;
  if p_player is not null and not exists (select 1 from public.side_game_players where id = p_player and game_id = p_game) then
    raise exception 'That player isn''t in this game.' using errcode = '22023';
  end if;
  insert into public.side_game_payments (game_id, player_id, event_id, amount, method, note)
  values (p_game, p_player, g.event_id, round(p_amount, 2), coalesce(nullif(p_method, ''), 'cash'), nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- A count or distance try. Count: targets broken. Distance: yards of the break, or null for no break.
create or replace function public.record_side_try(p_game uuid, p_player uuid, p_score numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_staff(p_game);
  v_id uuid;
begin
  if g.kind = 'elimination' then
    raise exception '% is played in rounds.', g.name using errcode = '22023';
  end if;
  if not exists (select 1 from public.side_game_players where id = p_player and game_id = p_game) then
    raise exception 'That player isn''t in this game.' using errcode = '22023';
  end if;
  if g.kind = 'count' then
    if p_score is null or p_score < 0 or p_score <> trunc(p_score) then
      raise exception 'Enter how many targets were broken.' using errcode = '22023';
    end if;
    if g.targets is not null and p_score > g.targets then
      raise exception '% throws % targets, so % is too many.', g.name, g.targets, p_score using errcode = '22023';
    end if;
  elsif p_score is not null and (p_score <= 0 or p_score > 1000) then
    raise exception 'Enter the distance in yards, from 1 to 1,000.' using errcode = '22023';
  end if;
  insert into public.side_game_tries (game_id, player_id, event_id, score) values (p_game, p_player, g.event_id, p_score)
  returning id into v_id;
  perform public.request_standings_build(g.event_id);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Elimination rounds
-- ---------------------------------------------------------------------------

-- Starts a round with the players in line order.
create or replace function public.start_side_round(p_game uuid, p_players uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  g public.side_games := public.side_game_for_staff(p_game);
  v_id uuid;
  v_no int;
begin
  if g.kind <> 'elimination' then
    raise exception '% isn''t played in rounds.', g.name using errcode = '22023';
  end if;
  if exists (select 1 from public.side_game_rounds where game_id = p_game and status = 'running') then
    raise exception 'A round of % is already going. Finish it first.', g.name using errcode = '22023';
  end if;
  if coalesce(cardinality(p_players), 0) < 2 then
    raise exception 'A round needs at least two players.' using errcode = '22023';
  end if;
  if (select count(distinct x) from unnest(p_players) x) <> cardinality(p_players) then
    raise exception 'A player is listed twice.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_players) x where not exists (select 1 from public.side_game_players p where p.id = x and p.game_id = p_game)) then
    raise exception 'A player isn''t in this game.' using errcode = '22023';
  end if;
  select coalesce(max(round_no), 0) + 1 into v_no from public.side_game_rounds where game_id = p_game;
  insert into public.side_game_rounds (game_id, event_id, round_no) values (p_game, g.event_id, v_no) returning id into v_id;
  insert into public.side_game_round_players (round_id, player_id, line_order)
  select v_id, x, ord::int from unnest(p_players) with ordinality as u(x, ord);
  perform public.request_standings_build(g.event_id);
  return v_id;
end;
$$;

-- Marks a strike (out once the game's strikes are reached), or undoes the last mark.
-- The round finishes by itself when one player is left.
create or replace function public.mark_side_round(p_round uuid, p_player uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.side_game_rounds;
  g public.side_games;
  rp public.side_game_round_players;
  v_last jsonb;
  v_left int;
begin
  select * into r from public.side_game_rounds where id = p_round for update;
  if r.id is null then
    raise exception 'That round no longer exists.' using errcode = '22023';
  end if;
  g := public.side_game_for_staff(r.game_id);

  if p_action = 'undo' then
    if jsonb_array_length(r.log) = 0 then
      raise exception 'Nothing to undo.' using errcode = '22023';
    end if;
    v_last := r.log -> (jsonb_array_length(r.log) - 1);
    update public.side_game_round_players set
      strikes = greatest(strikes - 1, 0),
      out_order = case when (v_last ->> 'out')::boolean then null else out_order end
    where round_id = p_round and player_id = (v_last ->> 'player')::uuid;
    update public.side_game_rounds set log = log - (jsonb_array_length(log) - 1), status = 'running', finished_at = null where id = p_round;
    perform public.request_standings_build(g.event_id);
    return;
  end if;

  if p_action <> 'strike' then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  if r.status <> 'running' then
    raise exception 'This round is over.' using errcode = '22023';
  end if;
  select * into rp from public.side_game_round_players where round_id = p_round and player_id = p_player;
  if rp.player_id is null then
    raise exception 'That player isn''t in this round.' using errcode = '22023';
  end if;
  if rp.out_order is not null then
    raise exception 'That player is already out.' using errcode = '22023';
  end if;
  update public.side_game_round_players set
    strikes = strikes + 1,
    out_order = case when strikes + 1 >= g.strikes
                     then (select coalesce(max(out_order), 0) + 1 from public.side_game_round_players where round_id = p_round) end
  where round_id = p_round and player_id = p_player
  returning * into rp;
  update public.side_game_rounds set log = log || jsonb_build_array(jsonb_build_object('player', p_player, 'out', rp.out_order is not null))
  where id = p_round;
  select count(*) into v_left from public.side_game_round_players where round_id = p_round and out_order is null;
  if v_left <= 1 then
    update public.side_game_rounds set status = 'done', finished_at = now() where id = p_round;
  end if;
  perform public.request_standings_build(g.event_id);
end;
$$;

-- Organizers (coaches at practice) can delete a round, a try, a payment or a player.
create or replace function public.delete_side_round(p_round uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.side_games;
begin
  g := public.side_game_for_admin((select game_id from public.side_game_rounds where id = p_round));
  delete from public.side_game_rounds where id = p_round;
  perform public.request_standings_build(g.event_id);
end;
$$;

create or replace function public.delete_side_try(p_try uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.side_games;
begin
  g := public.side_game_for_admin((select game_id from public.side_game_tries where id = p_try));
  delete from public.side_game_tries where id = p_try;
  perform public.request_standings_build(g.event_id);
end;
$$;

create or replace function public.delete_side_payment(p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.side_game_for_admin((select game_id from public.side_game_payments where id = p_payment));
  delete from public.side_game_payments where id = p_payment;
end;
$$;

create or replace function public.delete_side_player(p_player uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  g public.side_games;
begin
  g := public.side_game_for_admin((select game_id from public.side_game_players where id = p_player));
  if exists (select 1 from public.side_game_round_players where player_id = p_player) then
    raise exception 'They played in a round. Delete the round first.' using errcode = '22023';
  end if;
  delete from public.side_game_players where id = p_player;
  perform public.request_standings_build(g.event_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Practice stats: elimination rounds won and played per club member, per practice.
-- Same visibility as members_practice_data(): coaches and board see everyone, parents their own.
-- ---------------------------------------------------------------------------
create or replace function public.side_game_member_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ids uuid[];
begin
  if auth.uid() is null or public.is_anonymous_user() then
    return '[]'::jsonb;
  end if;
  if public.is_coach() then
    select array_agg(id) into v_ids from public.club_members;
  else
    select array_agg(distinct g.member_id) into v_ids from public.guardians g where g.user_id = auth.uid();
  end if;
  if v_ids is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member', x.member_id, 'name', (select public.club_display_name(m.first_name, m.last_name) from public.club_members m where m.id = x.member_id),
      'practice', x.event_id, 'date', x.event_date, 'game', x.game_name,
      'played', x.played, 'won', x.won) order by x.event_date, x.game_name)
    from (
      select p.member_id, e.id as event_id, e.event_date, g.name as game_name,
             count(*) as played,
             count(*) filter (where rp.out_order is null and r.status = 'done') as won
      from public.side_game_round_players rp
      join public.side_game_rounds r on r.id = rp.round_id
      join public.side_game_players p on p.id = rp.player_id
      join public.side_games g on g.id = r.game_id
      join public.events e on e.id = r.event_id
      where e.kind = 'practice' and e.deleted_at is null and r.status = 'done'
        and p.member_id = any (v_ids)
      group by p.member_id, e.id, e.event_date, g.name
    ) x), '[]'::jsonb);
end;
$$;

revoke all on function public.side_game_for_staff(uuid, boolean), public.side_game_for_admin(uuid),
  public.side_player_name(public.side_game_players), public.side_games_data(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.side_games_state(uuid), public.save_side_game(uuid, uuid, jsonb), public.set_side_game_status(uuid, text),
  public.delete_side_game(uuid), public.add_side_player(uuid, jsonb), public.record_side_payment(uuid, uuid, numeric, text, text),
  public.record_side_try(uuid, uuid, numeric), public.start_side_round(uuid, uuid[]), public.mark_side_round(uuid, uuid, text),
  public.delete_side_round(uuid), public.delete_side_try(uuid), public.delete_side_payment(uuid), public.delete_side_player(uuid),
  public.side_game_member_stats()
  from public, anon;
grant execute on function public.side_games_state(uuid), public.save_side_game(uuid, uuid, jsonb), public.set_side_game_status(uuid, text),
  public.delete_side_game(uuid), public.add_side_player(uuid, jsonb), public.record_side_payment(uuid, uuid, numeric, text, text),
  public.record_side_try(uuid, uuid, numeric), public.start_side_round(uuid, uuid[]), public.mark_side_round(uuid, uuid, text),
  public.delete_side_round(uuid), public.delete_side_try(uuid), public.delete_side_payment(uuid), public.delete_side_player(uuid),
  public.side_game_member_stats()
  to authenticated;
-- The standings builder (service role) reads only the public-safe data.
create or replace function public.side_games_board(p_event uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.side_games_data(p_event, false);
$$;
revoke all on function public.side_games_board(uuid) from public, anon, authenticated;
grant execute on function public.side_games_board(uuid) to service_role;
