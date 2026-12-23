/** Connection settings that apply to every room opened in this browser. */

/** n0's address lookup service, which iroh uses by default. */
const DEFAULT_LOOKUP_URL = 'https://dns.iroh.link/pkarr';

/**
 * STUN tells a browser its own public address, which WebRTC needs for direct
 * connections across the internet. It carries no room data.
 */
const DEFAULT_STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

export interface NetSettings {
  /** null selects n0's public relays. */
  relayUrl: string | null;
  lookupUrl: string | null;
  stunUrls: string[];
}

const KEY = 'fire-moss:relay-url';

export function savedRelayUrl(): string {
  return localStorage.getItem(KEY) ?? '';
}

/** Throws when `value` is not an http(s) URL. An empty value restores the default. */
export function saveRelayUrl(value: string): void {
  const trimmed = value.trim();
  if (!trimmed) {
    localStorage.removeItem(KEY);
    return;
  }
  const url = new URL(trimmed);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('A relay address starts with https://');
  }
  localStorage.setItem(KEY, url.href);
}

/**
 * `?relay=<url>` runs self-contained: that relay, and no third-party lookup or
 * STUN service. The end-to-end tests and offline networks use it.
 */
export function loadSettings(query = location.search): NetSettings {
  const isolated = new URLSearchParams(query).get('relay');
  if (isolated) return { relayUrl: isolated, lookupUrl: null, stunUrls: [] };
  return {
    relayUrl: savedRelayUrl() || null,
    lookupUrl: DEFAULT_LOOKUP_URL,
    stunUrls: DEFAULT_STUN_URLS,
  };
}
