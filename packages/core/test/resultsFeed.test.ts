import { describe, expect, it } from 'vitest';
import { buildResultsFeed, resultsEvent, RESULTS_FEED_MAX, type ResultsEvent } from '../src/resultsFeed.ts';
import { buildStandings } from '../src/standings.ts';
import type { EventConfig, ScoreRecord, Shooter } from '../src/types.ts';
import { scoreStation, shooter, station } from './fixtures.ts';

const st = station('s1', 1);
const event: EventConfig = { id: 'ev', name: 'Fall Classic', tieBreak: 'shoot-off', lewisGroups: null, teamBestN: null, adultNameFormat: 'full' };
const meta = { id: 'ev', name: 'Fall Classic', date: '2027-05-01', venue: 'Buck Horn Creek Ranch', slug: 'fall-27' };
const divisions = [
  { id: 'm', name: 'Adult Male', sortOrder: 1, awardsDepth: 3 },
  { id: 'f', name: 'Adult Female', sortOrder: 2, awardsDepth: 3 },
  { id: 'j', name: 'Junior Male', sortOrder: 3, awardsDepth: 3 },
];
const standings = (shooters: Shooter[], scores: ScoreRecord[], teams = [{ id: 't', name: 'Orange Crush' }]) =>
  buildStandings({ event, stations: [st], divisions, teams, shooters, squads: [], scores, confirmations: [], disputes: [] }).standings;

const ray = shooter('ray', 'Ray', 'Delgado', { divisionId: 'm', teamId: 't' });
const ana = shooter('ana', 'Ana', 'Ruiz', { divisionId: 'f', teamId: 't' });
const bo = shooter('bo', 'Bo', 'Hart', { divisionId: 'm' });

describe('results feed', () => {
  it('lists high overall, each division’s winner and the top team', () => {
    const s = standings([ray, ana, bo], [...scoreStation('ray', st, 'HHHH'), ...scoreStation('ana', st, 'HHHM'), ...scoreStation('bo', st, 'HMMM')]);
    expect(resultsEvent(meta, s, 'https://app.example')).toEqual({
      id: 'ev', name: 'Fall Classic', date: '2027-05-01', venue: 'Buck Horn Creek Ranch', targets: 4, shooters: 3,
      url: 'https://app.example/e/fall-27/board',
      highOverall: { names: ['Ray Delgado'], score: 4 },
      divisions: [
        { division: 'Adult Male', names: ['Ray Delgado'], score: 4 },
        { division: 'Adult Female', names: ['Ana Ruiz'], score: 3 },
      ],
      topTeam: { names: ['Orange Crush'], score: 7 },
    });
  });

  it('names everyone tied for first, and leaves out withdrawn shooters', () => {
    const out = { ...bo, withdrawn: true };
    const s = standings([ray, ana, out], [...scoreStation('ray', st, 'HHMM'), ...scoreStation('ana', st, 'MMHH'), ...scoreStation('bo', st, 'HHHH')], []);
    const e = resultsEvent({ ...meta, slug: null }, s, 'https://app.example')!;
    expect(e.highOverall).toEqual({ names: ['Ana Ruiz', 'Ray Delgado'], score: 2 });
    expect(e.shooters).toBe(2);
    expect(e.topTeam).toBeNull();
    expect(e.url).toBe('https://app.example/e/ev/board');
  });

  it('has no entry for an event nobody scored in', () => {
    expect(resultsEvent(meta, standings([ray], []), 'https://app.example')).toBeNull();
  });

  it('puts the newest event first, undated ones last, and keeps a limited number', () => {
    const e = (id: string, date: string | null) => ({ id, name: id, date }) as ResultsEvent;
    const feed = buildResultsFeed({ name: 'Poth', slug: 'poth' }, [e('a', '2026-10-01'), e('none', null), e('b', '2027-05-01')], new Date('2027-05-02T00:00:00Z'));
    expect(feed.events.map((x) => x.id)).toEqual(['b', 'a', 'none']);
    expect(feed).toMatchObject({ version: 1, club: { name: 'Poth', slug: 'poth' }, generatedAt: '2027-05-02T00:00:00.000Z' });
    expect(buildResultsFeed({ name: 'P', slug: 'p' }, Array.from({ length: 30 }, (_, i) => e(`x${i}`, null))).events).toHaveLength(RESULTS_FEED_MAX);
  });
});
