import { describe, expect, it } from 'vitest';
import {
  demoProgress,
  demoStandingsAfter,
  DEMO_CONFIRMATIONS_PER_STEP,
  DEMO_CYCLE_SECONDS,
  DEMO_FINAL_HOLD_SECONDS,
  DEMO_SECONDS_PER_STEP,
  DEMO_STEPS,
  DEMO_TOTAL_CONFIRMATIONS,
} from '../src/board/demoStandings.ts';
import { diffStandings } from '../src/board/movement.ts';

describe('demo shoot', () => {
  it('runs on the clock: two squads finish a station every 3 seconds, the shoot takes about 2 minutes, then holds and restarts', () => {
    const at = (s: number) => demoProgress(s * 1000);
    const cycle = DEMO_CYCLE_SECONDS;
    const base = Math.ceil(1_800_000_000 / cycle) * cycle; // start of a cycle
    expect(at(base)).toBe(0);
    expect(at(base + DEMO_SECONDS_PER_STEP - 1)).toBe(0);
    expect(at(base + DEMO_SECONDS_PER_STEP)).toBe(DEMO_CONFIRMATIONS_PER_STEP);
    expect(at(base + cycle - DEMO_FINAL_HOLD_SECONDS)).toBe(DEMO_TOTAL_CONFIRMATIONS); // final hold begins
    expect(at(base + cycle - 1)).toBe(DEMO_TOTAL_CONFIRMATIONS);
    expect(at(base + cycle)).toBe(0); // starts again
    expect(DEMO_SECONDS_PER_STEP).toBe(3);
    const shoot = DEMO_STEPS * DEMO_SECONDS_PER_STEP;
    expect(shoot).toBeGreaterThanOrEqual(105);
    expect(shoot).toBeLessThanOrEqual(135);
  });

  it('every squad mixes at least three divisions', () => {
    const { squads } = demoStandingsAfter(DEMO_TOTAL_CONFIRMATIONS);
    for (const squad of squads.values()) {
      expect(new Set(squad.shooters.map((s) => s.division)).size).toBeGreaterThanOrEqual(3);
    }
  });

  it('a single confirmation moves several divisions and teams', () => {
    let divisionsTouched = 0;
    let teamsTouched = 0;
    for (let k = 1; k <= DEMO_TOTAL_CONFIRMATIONS; k++) {
      const a = demoStandingsAfter(k - 1).standings;
      const b = demoStandingsAfter(k).standings;
      const divTotal = (s: typeof a) => s.divisions.map((d) => d.rows.reduce((n, r) => n + r.total, 0));
      const da = divTotal(a);
      divisionsTouched += divTotal(b).filter((t, i) => t !== da[i]).length;
      const ta = new Map(a.teams.map((t) => [t.teamId, t.total]));
      teamsTouched += b.teams.filter((t) => t.total !== ta.get(t.teamId)).length;
    }
    expect(divisionsTouched / DEMO_TOTAL_CONFIRMATIONS).toBeGreaterThanOrEqual(3);
    expect(teamsTouched / DEMO_TOTAL_CONFIRMATIONS).toBeGreaterThanOrEqual(2.5);
  });

  it('over a shoot, every division leader and every team position changes, and the overall lead changes hands', () => {
    const divisionLeadChanges = new Map<string, number>();
    const teamRankChanges = new Map<string, number>();
    let overallLeadChanges = 0;
    for (let k = 2; k <= DEMO_TOTAL_CONFIRMATIONS; k++) {
      const a = demoStandingsAfter(k - 1).standings;
      const b = demoStandingsAfter(k).standings;
      if (diffStandings(a, b).newLeader) overallLeadChanges++;
      for (const d of b.divisions) {
        const before = a.divisions.find((x) => x.id === d.id)!.rows[0]?.shooterId;
        if (before && d.rows[0] && before !== d.rows[0].shooterId) divisionLeadChanges.set(d.name, (divisionLeadChanges.get(d.name) ?? 0) + 1);
      }
      for (const t of b.teams) {
        const before = a.teams.find((x) => x.teamId === t.teamId)!.rank;
        if (before !== t.rank) teamRankChanges.set(t.name, (teamRankChanges.get(t.name) ?? 0) + 1);
      }
    }
    expect(overallLeadChanges).toBeGreaterThanOrEqual(2);
    expect([...divisionLeadChanges.keys()].sort()).toEqual(
      ['Adult Female', 'Adult Male', 'Intermediate Female', 'Intermediate Male', 'Junior Female', 'Junior Male'],
    );
    expect(teamRankChanges.size).toBe(6);
  });
});
