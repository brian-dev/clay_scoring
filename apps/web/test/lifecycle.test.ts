import { describe, expect, it } from 'vitest';
import { archiveWarning } from '../src/components/Lifecycle.tsx';
import { fmtDay, lifecycleState, localLifecycle, purgeDate, sameName, splitByLifecycle } from '../src/lib/lifecycle.ts';

const item = (archivedAt: string | null, deletedAt: string | null) => ({ id: 'x', name: 'Spring Shoot', archivedAt, deletedAt });

describe('archive and Trash', () => {
  it('sorts items into the list, the archive and Trash (Trash wins)', () => {
    const items = [item(null, null), item('2026-12-01', null), item('2026-12-01', '2026-12-02'), item(null, '2026-12-03')];
    const g = splitByLifecycle(items);
    expect([g.active.length, g.archived.length, g.trash.length]).toEqual([1, 1, 2]);
    expect(lifecycleState(items[2]!)).toBe('trash');
  });

  it('removes things for good 30 days after they were deleted', () => {
    expect(purgeDate('2026-12-16T18:00:00Z').toISOString()).toBe('2027-01-15T18:00:00.000Z');
    expect(fmtDay(new Date('2027-01-15T18:00:00Z'), new Date('2026-12-16'))).toBe('Jan 15, 2027');
    expect(fmtDay(new Date('2026-12-20T18:00:00Z'), new Date('2026-12-16'))).toBe('Dec 20');
  });

  it('accepts the name with different case and spacing', () => {
    expect(sameName('  spring   SHOOT ', 'Spring Shoot')).toBe(true);
    expect(sameName('Spring', 'Spring Shoot')).toBe(false);
  });

  it('warns before archiving anything that is not locked yet', () => {
    expect(archiveWarning('event', { ...item(null, null), status: 'live' })).toMatch(/still live.*locks it/);
    expect(archiveWarning('event', { ...item(null, null), status: 'setup' })).toMatch(/being set up/);
    expect(archiveWarning('event', { ...item(null, null), status: 'locked' })).toBeNull();
    expect(archiveWarning('practice', { ...item(null, null), status: 'live' })).toMatch(/locks/);
  });

  it('archiving locks; restoring keeps it locked; delete forever needs Trash and the name', async () => {
    const rec = { id: 'e1', name: 'Spring Shoot', status: 'live', archivedAt: null as string | null, deletedAt: null as string | null };
    let gone = false;
    const api = localLifecycle((id) => (id === 'e1' && !gone ? rec : undefined), () => {}, () => { gone = true; }, (m) => new Error(m));
    await api.archive('e1');
    expect(rec.status).toBe('locked');
    await api.unarchive('e1');
    expect([rec.archivedAt, rec.status]).toEqual([null, 'locked']);
    await expect(api.purge('e1', 'Spring Shoot')).rejects.toThrow('Trash first');
    await api.trash('e1');
    await expect(api.purge('e1', 'Fall Shoot')).rejects.toThrow('exactly');
    await api.purge('e1', 'spring shoot');
    expect(gone).toBe(true);
  });
});
