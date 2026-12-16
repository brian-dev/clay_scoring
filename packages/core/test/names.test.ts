import { describe, expect, it } from 'vitest';
import { displayName } from '../src/names.ts';

describe('displayName', () => {
  it('shows every shooter, minors included, by first and last name', () => {
    expect(displayName({ firstName: 'Kaden', lastName: 'Whitfield', isMinor: true })).toBe('Kaden Whitfield');
    expect(displayName({ firstName: 'Ray', lastName: 'Delgado', isMinor: false })).toBe('Ray Delgado');
  });

  it('can show everyone as first initial and last name', () => {
    expect(displayName({ firstName: 'Ray', lastName: 'Delgado', isMinor: false }, 'initial-last')).toBe('R. Delgado');
    expect(displayName({ firstName: 'Kaden', lastName: 'Whitfield', isMinor: true }, 'initial-last')).toBe('K. Whitfield');
  });

  it('tidies stray whitespace and copes with a missing last name', () => {
    expect(displayName({ firstName: '  Nora ', lastName: '', isMinor: true })).toBe('Nora');
    expect(displayName({ firstName: 'Mary  Beth', lastName: ' Strand ', isMinor: false })).toBe('Mary Beth Strand');
  });
});
