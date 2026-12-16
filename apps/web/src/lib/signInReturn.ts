/**
 * Where to come back to after an email-link or Google sign-in. Supabase sends people back to
 * the address we ask for, but if that address isn't on its allow list it falls back to the
 * app's front page. Remembering the page lets the front page pass the sign-in on to it.
 */
const KEY = 'birdline.signInReturn';

export function rememberSignInReturn() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ path: location.pathname, at: Date.now() }));
  } catch {
    /* storage blocked */
  }
}

/** True when this URL carries a sign-in result (PKCE code, tokens or an error) for Supabase to read. */
export function hasSignInResult(search: string, hash: string): boolean {
  return /[?&](code|error_description)=/.test(search) || /access_token=|error_description=/.test(hash);
}

/** The page the person signed in from (within the last hour), or the coaches' practices page. */
export function signInReturnPath(): string {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const { path, at } = JSON.parse(raw) as { path: string; at: number };
      if (Date.now() - at < 3_600_000 && path.startsWith('/') && !path.startsWith('//') && path !== '/') return path;
    }
  } catch {
    /* ignore */
  }
  return '/coach';
}
