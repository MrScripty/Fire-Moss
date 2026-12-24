import { text } from './decode';

/**
 * Boards are addressed by the URL fragment, which browsers never send to the
 * web server: the host of the page cannot see which boards are opened.
 */
const PREFIX = '#board=';
/**
 * What a link can say besides which board it is for, after the invite and
 * separated by `&`. Whatever a version does not know, it leaves alone.
 */
const AREA = 'area';

/** With an area, the link opens the board right there. */
export function boardUrl(invite: string, area?: string): string {
  const place = area ? `&${AREA}=${encodeURIComponent(area)}` : '';
  return `${location.origin}${location.pathname}${location.search}${PREFIX}${invite}${place}`;
}

export function inviteFromUrl(hash = location.hash): string | null {
  return hash.startsWith(PREFIX) ? inviteFromText(hash) : null;
}

/** Accepts a full link or just the invite part of one. */
export function inviteFromText(link: string): string {
  const trimmed = link.trim();
  const at = trimmed.indexOf(PREFIX);
  const invite = at >= 0 ? trimmed.slice(at + PREFIX.length) : trimmed;
  // Invites consist of letters, digits, - and _ only.
  return invite.split('&', 1)[0]!;
}

/** The area that a link leads to. */
export function areaFromText(link: string): string | null {
  const [, ...rest] = link.trim().split('&');
  return text(new URLSearchParams(rest.join('&')).get(AREA), 64) || null;
}

export function showInvite(invite: string | null): void {
  const url = invite ? boardUrl(invite) : `${location.pathname}${location.search}`;
  history.replaceState(null, '', url);
}
