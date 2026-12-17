import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nextSquadTeamName, squadLabel, SQUAD_TEAM_NAMES } from '../src/admin/teamNames.ts';

describe('generated team names', () => {
  it('match the database list exactly, in order', () => {
    const sql = readFileSync(new URL('../../../supabase/migrations/20261217010000_squad_teams.sql', import.meta.url), 'utf8');
    const block = sql.slice(sql.indexOf('select array['), sql.indexOf(']::text[]'));
    const fromSql = [...block.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replace(/''/g, "'"));
    expect(fromSql).toEqual([...SQUAD_TEAM_NAMES]);
  });

  it('are unique, short and clean', () => {
    expect(new Set(SQUAD_TEAM_NAMES.map((n) => n.toLowerCase())).size).toBe(SQUAD_TEAM_NAMES.length);
    for (const n of SQUAD_TEAM_NAMES) expect(n.length).toBeLessThanOrEqual(40);
    const blocked = /\b(kill|killer|dead|death|blood|shoot ?to|hell|damn|sexy|booze|beer)\b/i;
    expect(SQUAD_TEAM_NAMES.filter((n) => blocked.test(n))).toEqual([]);
  });

  it('picks the first unused name, then falls back to the squad number', () => {
    expect(nextSquadTeamName([], 4, () => 0)).toBe('The Clay Crushers');
    expect(nextSquadTeamName(['the clay crushers', 'Karnes Ag'], 4, () => 0)).toBe('Orange Crush');
    expect(nextSquadTeamName([], 4, () => 0.999)).toBe('The Pull Crew');
    // Random, never a name that's taken, and every name can come up.
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const n = nextSquadTeamName(['Orange Crush'], 4);
      expect(n).not.toBe('Orange Crush');
      seen.add(n);
    }
    expect(seen.size).toBe(SQUAD_TEAM_NAMES.length - 1);
    expect(nextSquadTeamName(SQUAD_TEAM_NAMES, 31)).toBe('Squad 31');
    expect(squadLabel(3, 'Orange Crush')).toBe('Orange Crush · Squad 3');
    expect(squadLabel(3, null)).toBe('Squad 3');
  });
});
