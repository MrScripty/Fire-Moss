/**
 * Where the browser tests find the app and the relay. Copies of the repository
 * that are tested at the same time each need their own `FIRE_MOSS_TEST_LANE`,
 * or one would test what another one built.
 */
const lane = Number(process.env.FIRE_MOSS_TEST_LANE ?? 0);
if (!Number.isInteger(lane) || lane < 0 || lane > 50) {
  throw new Error('FIRE_MOSS_TEST_LANE must be a whole number from 0 to 50');
}

export const APP_PORT = 4173 + lane;
export const RELAY_PORT = 3341 + lane;
export const APP_ORIGIN = `http://localhost:${APP_PORT}`;
/** Makes the app use only the relay on this computer. */
export const QUERY = `?relay=http://localhost:${RELAY_PORT}/`;
