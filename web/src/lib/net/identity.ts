/**
 * Endpoint identities.
 *
 * Reusing an identity keeps invites that name it working after a reload. Two
 * live tabs must never share one, so each tab holds a Web Lock on a slot.
 */
import { generateIdentity } from '../../generated/net/fire_moss_net';

const MAX_SLOTS = 32;

export interface Identity {
  secretKey: Uint8Array;
  release(): void;
}

export async function claimIdentity(): Promise<Identity> {
  for (let slot = 0; slot < MAX_SLOTS; slot += 1) {
    const release = await tryLock(`fire-moss:identity:${slot}`);
    if (release) return { secretKey: loadKey(slot), release };
  }
  // More tabs than slots: a throwaway identity still works.
  return { secretKey: generateIdentity(), release: () => {} };
}

function tryLock(name: string): Promise<(() => void) | null> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        // The lock is held until this promise settles or the tab closes.
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}

function loadKey(slot: number): Uint8Array {
  const name = `fire-moss:identity:${slot}`;
  const saved = localStorage.getItem(name);
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return fromHex(saved);
  const key = generateIdentity();
  localStorage.setItem(name, toHex(key));
  return key;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}
