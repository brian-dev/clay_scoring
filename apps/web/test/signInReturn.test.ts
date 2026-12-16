import { describe, expect, it } from 'vitest';
import { hasSignInResult } from '../src/lib/signInReturn.ts';

describe('hasSignInResult', () => {
  it('spots a PKCE code, tokens or an error coming back from sign-in', () => {
    expect(hasSignInResult('?code=abc123', '')).toBe(true);
    expect(hasSignInResult('?x=1&code=abc', '')).toBe(true);
    expect(hasSignInResult('', '#access_token=t&refresh_token=r')).toBe(true);
    expect(hasSignInResult('?error_description=Expired', '')).toBe(true);
  });
  it('ignores ordinary visits', () => {
    expect(hasSignInResult('', '')).toBe(false);
    expect(hasSignInResult('?demoSpeed=3', '')).toBe(false);
    expect(hasSignInResult('?qrcode=1', '')).toBe(false);
  });
});
