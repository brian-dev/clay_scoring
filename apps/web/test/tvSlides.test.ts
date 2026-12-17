import { describe, expect, it } from 'vitest';
import { buildSideGames } from '@slayin/core';
import { demoStandingsAfter } from '../src/board/demoStandings.ts';
import { DIVISIONS_PER_PAGE, keepSlide, ROWS_PER_PAGE, tvSlides } from '../src/board/tvSlides.ts';

describe('clubhouse TV carousel', () => {
  const base = demoStandingsAfter(40).standings;

  it('pages divisions and teams so each panel fits, then adds side games', () => {
    const divisions = Array.from({ length: 8 }, (_, i) => ({ ...base.divisions[0]!, id: `d${i}`, name: `Div ${i}` }));
    const teams = Array.from({ length: ROWS_PER_PAGE + 3 }, (_, i) => ({ ...base.teams[0]!, teamId: `t${i}`, name: `Team ${i}` }));
    const sideGames = buildSideGames([
      { id: 'f', name: 'Flurry', kind: 'count', preset: 'flurry', targets: 25, status: 'open', rounds: [],
        players: [{ id: 'a', name: 'Ann', is_group: false, best: 20 }, { id: 'b', name: 'Ben', is_group: false, best: 20 }] },
      { id: 'k', name: 'Knockout', kind: 'elimination', preset: 'knockout', status: 'open',
        players: [{ id: 'a', name: 'Ann', is_group: false }, { id: 'b', name: 'Ben', is_group: false }],
        rounds: [{ id: 'r1', no: 1, status: 'done', players: [{ player: 'a', line: 1, strikes: 0 }, { player: 'b', line: 2, strikes: 1, out: 1 }] }] },
    ]);
    const slides = tvSlides({ ...base, divisions, teams, games: null, lewis: null, sideGames });
    expect(slides.map((s) => [s.title, s.page])).toEqual([
      ['Division leaders', '1 of 2'], ['Division leaders', '2 of 2'],
      ['Team awards', '1 of 2'], ['Team awards', '2 of 2'],
      ['Side game · Flurry', null], ['Side game · Knockout · rounds won', null],
    ]);
    const first = slides[0]!;
    expect(first.kind === 'divisions' && first.divisions.length).toBe(DIVISIONS_PER_PAGE);
    const flurry = slides[4]!;
    expect(flurry.kind === 'list' && flurry.rows.map((r) => [r.rank, r.score])).toEqual([['T1', '20/25'], ['T1', '20/25']]);
    const ko = slides[5]!;
    expect(ko.kind === 'list' && ko.note).toBe('Round 1: 1st Ann · 2nd Ben');
  });

  it('leaves out teams when there are none and stays on the same panel after a refresh', () => {
    const slides = tvSlides({ ...base, teams: [], sideGames: undefined });
    expect(slides.some((s) => s.title === 'Team awards')).toBe(false);
    expect(keepSlide(slides, slides[slides.length - 1]!.key)).toBe(slides.length - 1);
    expect(keepSlide(slides, 'gone')).toBe(0);
    expect(tvSlides(null)).toEqual([]);
  });
});
