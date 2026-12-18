import { describe, expect, it } from 'vitest';
import { menuSections } from '../src/components/AppMenu.tsx';
import { okDuration } from '../src/lib/toast.tsx';

describe('menu', () => {
  it('links the leaderboard and TV of the event being viewed', () => {
    const links = menuSections('/e/slayin-2027', true).flatMap((s) => s.items.map((i) => i.to));
    expect(links).toEqual(['/e/slayin-2027/board', '/e/slayin-2027/tv', '/score', '/score/side', '/referee', '/admin', '/coach', '/account']);
  });
  it('offers "Find an event" when no event is known', () => {
    const follow = menuSections('', false)[0]!.items;
    expect(follow.map((i) => [i.label, i.to])).toEqual([['Find an event', '/']]);
  });
  it('marks the page you are on', () => {
    const items = menuSections('', true).flatMap((s) => s.items);
    const here = (path: string) => items.filter((i) => i.match(path)).map((i) => i.label);
    expect(here('/admin/abc/stations')).toEqual(['Organizer console']);
    expect(here('/coach/p/123')).toEqual(['Team practices']);
    expect(here('/t/poth/coach/roster')).toEqual(['Team practices']);
    expect(here('/e/x/me/tok')).toEqual(['Leaderboard']);
    expect(here('/tv')).toEqual(['Clubhouse TV']);
    expect(here('/score')).toEqual(['Score a station']);
    expect(here('/score/side')).toEqual(['Run a side game']);
  });
});

describe('messages', () => {
  it('keeps longer success messages up longer, within limits', () => {
    expect(okDuration('Saved.')).toBe(4000);
    expect(okDuration('x'.repeat(100))).toBe(6000);
    expect(okDuration('x'.repeat(1000))).toBe(10000);
  });
});
