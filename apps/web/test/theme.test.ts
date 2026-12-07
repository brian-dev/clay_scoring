import { describe, expect, it } from 'vitest';
import { nextThemePref, resolveTheme } from '../src/lib/theme.ts';

describe('color theme', () => {
  it('auto follows the device; light and dark are pinned', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('the header button cycles Auto → Dark → Light → Auto', () => {
    expect(nextThemePref('auto')).toBe('dark');
    expect(nextThemePref('dark')).toBe('light');
    expect(nextThemePref('light')).toBe('auto');
  });
});
