import type { SideGameRaw, SidePlayerRaw } from '@slayin/core';
import {
  SideError,
  type MemberSideStat,
  type PayMethod,
  type SideGameInput,
  type SideGamesApi,
  type SideGameState,
  type SidePlayerInput,
} from './sideApi.ts';

/** Demo-mode side games, kept in this browser. Same rules as the database functions. */

const KEY = 'cs.demo.side';

interface DemoPlayer {
  id: string;
  shooterId: string | null;
  memberId: string | null;
  first: string;
  last: string;
  group: string | null;
  members: string[];
}
interface DemoRound {
  id: string;
  no: number;
  status: 'running' | 'done';
  log: { player: string; out: boolean }[];
  players: { player: string; line: number; strikes: number; out: number | null }[];
}
interface DemoGame extends Required<Omit<SideGameInput, 'targets'>> {
  id: string;
  eventId: string;
  targets: number | null;
  status: 'open' | 'closed';
  players: DemoPlayer[];
  tries: { id: string; player: string; score: number | null; at: string }[];
  payments: { id: string; player: string | null; amount: number; method: PayMethod; note: string | null; at: string }[];
  rounds: DemoRound[];
}
interface DemoStore {
  seq: number;
  games: DemoGame[];
}

export interface DemoRosterShooter {
  id: string;
  name: string;
  memberId?: string | null;
  practice?: { id: string; date: string } | null;
}

function load(): DemoStore {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as DemoStore | null) ?? { seq: 0, games: [] };
  } catch {
    return { seq: 0, games: [] };
  }
}
function save(s: DemoStore) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* memory only */
  }
}
const clean = (s: string | undefined | null) => (s ?? '').replace(/\s+/g, ' ').trim();
const nameOf = (p: DemoPlayer) => p.group ?? clean(`${p.first} ${p.last}`);

function toRaw(g: DemoGame, priv: boolean): SideGameState {
  const best = (pid: string) => {
    const scores = g.tries.filter((t) => t.player === pid && t.score != null).map((t) => Number(t.score));
    return scores.length ? Math.max(...scores) : null;
  };
  const players: SidePlayerRaw[] = g.players.map((p) => ({
    id: p.id,
    name: nameOf(p),
    is_group: !!p.group,
    ...(p.group ? { members: p.members } : {}),
    ...(p.shooterId ? { shooter_id: p.shooterId } : {}),
    ...(priv && p.memberId ? { member_id: p.memberId } : {}),
    ...(best(p.id) != null ? { best: best(p.id) } : {}),
    played: g.tries.some((t) => t.player === p.id),
    ...(priv
      ? {
          tries: g.tries.filter((t) => t.player === p.id).length,
          paid: g.payments.filter((m) => m.player === p.id).reduce((n, m) => n + m.amount, 0),
        }
      : {}),
  }));
  return {
    id: g.id, name: g.name, kind: g.kind, preset: g.preset, entry_type: g.entry_type, targets: g.targets,
    distance_rule: g.distance_rule, strikes: g.strikes, status: g.status, players,
    rounds: g.rounds.map((r) => ({
      id: r.id, no: r.no, status: r.status, undo: r.log.length > 0,
      players: [...r.players].sort((a, b) => a.line - b.line).map((p) => ({ player: p.player, line: p.line, strikes: p.strikes, out: p.out })),
    })),
    ...(priv
      ? {
          try_log: g.tries.map((t) => ({ ...t })),
          payments: g.payments.map((m) => ({ ...m })),
        }
      : {}),
  };
}

/** Public-safe side games for the demo board. */
export function demoSideBoard(eventId: string): SideGameRaw[] {
  return load().games.filter((g) => g.eventId === eventId).map((g) => toRaw(g, false));
}

export function createDemoSideApi(opts: {
  organizer: () => boolean;
  roster: (eventId: string) => Promise<DemoRosterShooter[]>;
  /** All of a club's practice rosters, for season stats. */
  practiceRosters?: (club: string) => Promise<DemoRosterShooter[]>;
}): SideGamesApi {
  const id = (s: DemoStore, p: string) => `${p}-${++s.seq}`;
  const tx = <T>(fn: (s: DemoStore) => T): T => {
    const s = load();
    const out = fn(s);
    save(s);
    return out;
  };
  const game = (s: DemoStore, gameId: string, needOpen = true) => {
    const g = s.games.find((x) => x.id === gameId);
    if (!g) throw new SideError('That side game no longer exists.');
    if (needOpen && g.status !== 'open') throw new SideError(`${g.name} is closed. An organizer can reopen it.`);
    return g;
  };
  const needOrganizer = () => {
    if (!opts.organizer()) throw new SideError('Only the people who run this event can do that.');
  };
  const findRound = (s: DemoStore, roundId: string) => {
    for (const g of s.games) {
      const r = g.rounds.find((x) => x.id === roundId);
      if (r) return { g, r };
    }
    throw new SideError('That round no longer exists.');
  };

  return {
    async state(eventId) {
      const s = load();
      const priv = opts.organizer();
      const roster = await opts.roster(eventId);
      return {
        organizer: priv,
        games: s.games.filter((g) => g.eventId === eventId).map((g) => toRaw(g, priv)),
        roster: roster.map((r) => ({ id: r.id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name)),
      };
    },

    async saveGame(eventId, gameId, input) {
      needOrganizer();
      const name = clean(input.name);
      if (!name) throw new SideError('Give the game a name.');
      if (name.length > 40) throw new SideError('Game names can be up to 40 characters.');
      return tx((s) => {
        if (s.games.some((g) => g.eventId === eventId && g.name.toLowerCase() === name.toLowerCase() && g.id !== gameId)) {
          throw new SideError(`There's already a side game called ${name}.`);
        }
        const fields = {
          name, kind: input.kind, preset: input.preset ?? 'custom',
          entry_type: input.kind === 'count' ? input.entry_type ?? 'individual' : 'individual',
          targets: input.kind === 'count' ? input.targets ?? null : null,
          distance_rule: input.distance_rule ?? 'measured',
          strikes: input.strikes ?? 1,
        } as const;
        if (!gameId) {
          const g: DemoGame = { id: id(s, 'sg'), eventId, status: 'open', players: [], tries: [], payments: [], rounds: [], ...fields };
          s.games.push(g);
          return g.id;
        }
        const g = game(s, gameId, false);
        if (g.kind !== input.kind && (g.tries.length || g.rounds.length)) throw new SideError('Scores are already in, so the kind of game can\u2019t change.');
        Object.assign(g, fields);
        return g.id;
      });
    },

    async setStatus(gameId, status) {
      needOrganizer();
      tx((s) => {
        const g = game(s, gameId, false);
        if (status === 'closed' && g.rounds.some((r) => r.status === 'running')) throw new SideError('Finish or delete the round in progress first.');
        g.status = status;
      });
    },

    async deleteGame(gameId) {
      needOrganizer();
      tx((s) => void (s.games = s.games.filter((g) => g.id !== gameId)));
    },

    async addPlayer(gameId, input: SidePlayerInput) {
      const roster = await (async () => {
        const g = game(load(), gameId);
        return opts.roster(g.eventId);
      })();
      return tx((s) => {
        const g = game(s, gameId);
        if ('shooter_id' in input) {
          const sh = roster.find((r) => r.id === input.shooter_id);
          if (!sh) throw new SideError('That shooter isn\u2019t registered for this event.');
          const have = g.players.find((p) => p.shooterId === sh.id);
          if (have) return have.id;
          const [first, ...rest] = sh.name.split(' ');
          const p: DemoPlayer = { id: id(s, 'sp'), shooterId: sh.id, memberId: sh.memberId ?? null, first: first ?? '', last: rest.join(' '), group: null, members: [] };
          g.players.push(p);
          return p.id;
        }
        if ('group_name' in input) {
          const group = clean(input.group_name);
          if (g.kind !== 'count' || g.entry_type === 'individual') throw new SideError(`${g.name} is for individuals only.`);
          if (!group) throw new SideError('Enter a group name.');
          if (group.length > 40) throw new SideError('Group names can be up to 40 characters.');
          const members = input.members.map(clean).filter(Boolean);
          const have = g.players.find((p) => p.group?.toLowerCase() === group.toLowerCase());
          if (have) {
            if (members.length) have.members = members;
            return have.id;
          }
          const p: DemoPlayer = { id: id(s, 'sp'), shooterId: null, memberId: null, first: '', last: '', group, members };
          g.players.push(p);
          return p.id;
        }
        const first = clean(input.first_name);
        const last = clean(input.last_name);
        if (!first) throw new SideError('Enter a first name.');
        if (first.length > 40 || last.length > 40) throw new SideError('Names can be up to 40 characters.');
        if (g.kind === 'count' && g.entry_type === 'group') throw new SideError(`${g.name} is for groups. Enter a group name.`);
        const reg = roster.find((r) => r.name.toLowerCase() === `${first} ${last}`.trim().toLowerCase());
        if (reg) {
          const have = g.players.find((p) => p.shooterId === reg.id);
          if (have) return have.id;
          const p: DemoPlayer = { id: id(s, 'sp'), shooterId: reg.id, memberId: reg.memberId ?? null, first, last, group: null, members: [] };
          g.players.push(p);
          return p.id;
        }
        const have = g.players.find((p) => !p.group && !p.shooterId && p.first.toLowerCase() === first.toLowerCase() && p.last.toLowerCase() === last.toLowerCase());
        if (have) return have.id;
        const p: DemoPlayer = { id: id(s, 'sp'), shooterId: null, memberId: null, first, last, group: null, members: [] };
        g.players.push(p);
        return p.id;
      });
    },

    async recordPayment(gameId, playerId, amount, method, note) {
      tx((s) => {
        const g = game(s, gameId, false);
        if (!(amount >= 0 && amount <= 10000)) throw new SideError('Enter an amount from 0 to 10,000.');
        if (playerId && !g.players.some((p) => p.id === playerId)) throw new SideError('That player isn\u2019t in this game.');
        g.payments.push({ id: id(s, 'pay'), player: playerId, amount: Math.round(amount * 100) / 100, method, note: clean(note) || null, at: new Date().toISOString() });
      });
    },

    async recordTry(gameId, playerId, score) {
      tx((s) => {
        const g = game(s, gameId);
        if (g.kind === 'elimination') throw new SideError(`${g.name} is played in rounds.`);
        if (!g.players.some((p) => p.id === playerId)) throw new SideError('That player isn\u2019t in this game.');
        if (g.kind === 'count') {
          if (score == null || score < 0 || !Number.isInteger(score)) throw new SideError('Enter how many targets were broken.');
          if (g.targets != null && score > g.targets) throw new SideError(`${g.name} throws ${g.targets} targets, so ${score} is too many.`);
        } else if (score != null && (score <= 0 || score > 1000)) {
          throw new SideError('Enter the distance in yards, from 1 to 1,000.');
        }
        g.tries.push({ id: id(s, 'try'), player: playerId, score, at: new Date().toISOString() });
      });
    },

    async startRound(gameId, playerIds) {
      return tx((s) => {
        const g = game(s, gameId);
        if (g.kind !== 'elimination') throw new SideError(`${g.name} isn\u2019t played in rounds.`);
        if (g.rounds.some((r) => r.status === 'running')) throw new SideError(`A round of ${g.name} is already going. Finish it first.`);
        if (playerIds.length < 2) throw new SideError('A round needs at least two players.');
        if (new Set(playerIds).size !== playerIds.length) throw new SideError('A player is listed twice.');
        if (playerIds.some((p) => !g.players.some((x) => x.id === p))) throw new SideError('A player isn\u2019t in this game.');
        const r: DemoRound = {
          id: id(s, 'rnd'), no: Math.max(0, ...g.rounds.map((x) => x.no)) + 1, status: 'running', log: [],
          players: playerIds.map((p, i) => ({ player: p, line: i + 1, strikes: 0, out: null })),
        };
        g.rounds.push(r);
        return r.id;
      });
    },

    async markRound(roundId, playerId, action) {
      tx((s) => {
        const { g, r } = findRound(s, roundId);
        game(s, g.id);
        if (action === 'undo') {
          const last = r.log.pop();
          if (!last) throw new SideError('Nothing to undo.');
          const p = r.players.find((x) => x.player === last.player)!;
          p.strikes = Math.max(0, p.strikes - 1);
          if (last.out) p.out = null;
          r.status = 'running';
          return;
        }
        if (r.status !== 'running') throw new SideError('This round is over.');
        const p = r.players.find((x) => x.player === playerId);
        if (!p) throw new SideError('That player isn\u2019t in this round.');
        if (p.out != null) throw new SideError('That player is already out.');
        p.strikes++;
        const out = p.strikes >= g.strikes;
        if (out) p.out = Math.max(0, ...r.players.map((x) => x.out ?? 0)) + 1;
        r.log.push({ player: playerId, out });
        if (r.players.filter((x) => x.out == null).length <= 1) r.status = 'done';
      });
    },

    async deleteRound(roundId) {
      needOrganizer();
      tx((s) => {
        const { g } = findRound(s, roundId);
        g.rounds = g.rounds.filter((r) => r.id !== roundId);
      });
    },
    async deleteTry(tryId) {
      needOrganizer();
      tx((s) => {
        for (const g of s.games) g.tries = g.tries.filter((t) => t.id !== tryId);
      });
    },
    async deletePayment(paymentId) {
      needOrganizer();
      tx((s) => {
        for (const g of s.games) g.payments = g.payments.filter((t) => t.id !== paymentId);
      });
    },
    async deletePlayer(playerId) {
      needOrganizer();
      tx((s) => {
        for (const g of s.games) {
          if (!g.players.some((p) => p.id === playerId)) continue;
          if (g.rounds.some((r) => r.players.some((p) => p.player === playerId))) throw new SideError('They played in a round. Delete the round first.');
          g.players = g.players.filter((p) => p.id !== playerId);
          g.tries = g.tries.filter((t) => t.player !== playerId);
          g.payments = g.payments.map((m) => (m.player === playerId ? { ...m, player: null } : m));
        }
      });
    },

    async memberStats(club) {
      const rosters = (await opts.practiceRosters?.(club)) ?? [];
      const out: MemberSideStat[] = [];
      for (const g of load().games) {
        for (const r of g.rounds) {
          if (r.status !== 'done') continue;
          for (const rp of r.players) {
            const p = g.players.find((x) => x.id === rp.player);
            const sh = p?.shooterId ? rosters.find((x) => x.id === p.shooterId) : undefined;
            const member = p?.memberId ?? sh?.memberId;
            if (!p || !member || !sh?.practice) continue;
            let row = out.find((x) => x.member === member && x.practice === sh.practice!.id && x.game === g.name);
            if (!row) out.push((row = { member, name: nameOf(p), practice: sh.practice.id, date: sh.practice.date, game: g.name, played: 0, won: 0 }));
            row.played++;
            if (rp.out == null) row.won++;
          }
        }
      }
      return out;
    },
  };
}
