/**
 * Boards are addressed by the URL fragment, which browsers never send to the
 * web server: the host of the page cannot see which boards are opened.
 */
const PREFIX = '#board=';

export function boardUrl(invite: string): string {
  return `${location.origin}${location.pathname}${location.search}${PREFIX}${invite}`;
}

export function inviteFromUrl(hash = location.hash): string | null {
  return hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : null;
}

/** Accepts a full link or just the invite part of one. */
export function inviteFromText(text: string): string {
  const trimmed = text.trim();
  const at = trimmed.indexOf(PREFIX);
  return at >= 0 ? trimmed.slice(at + PREFIX.length) : trimmed;
}

export function showInvite(invite: string | null): void {
  const url = invite ? boardUrl(invite) : `${location.pathname}${location.search}`;
  history.replaceState(null, '', url);
}
