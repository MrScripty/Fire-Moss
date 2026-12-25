/**
 * Makes the short sounds in src/lib/effects/sounds out of sines and noise, so
 * that nobody's recording is in them. Needs ffmpeg with libmp3lame, on the path.
 *
 *   npm run sounds
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RATE = 32_000;
const FOLDER = fileURLToPath(new URL('../src/lib/effects/sounds/', import.meta.url));
/** Loudest moment, in LUFS. Speech is usually around -20. */
const CUE = -30;
const GREETING = -27;
const HIGHEST_PEAK = 0.25;
const TURN = Math.PI * 2;

type Sound = Float64Array;
/** A value that may change over the time of a sound. */
type Curve = number | ((seconds: number) => number);

const at = (curve: Curve, seconds: number) => (typeof curve === 'number' ? curve : curve(seconds));
const silence = (seconds: number): Sound => new Float64Array(Math.ceil(seconds * RATE));

/** The same noise each time, so that making the sounds again changes nothing. */
function noise(seconds: number, seed: number): Sound {
  let state = seed;
  return silence(seconds).map(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  });
}

function mix(into: Sound, sound: Sound, start = 0, gain = 1): Sound {
  const offset = Math.round(start * RATE);
  for (let i = 0; i < sound.length && i + offset < into.length; i += 1) {
    into[i + offset]! += sound[i]! * gain;
  }
  return into;
}

function sine(seconds: number, frequency: Curve, level: Curve): Sound {
  let phase = 0;
  return silence(seconds).map((_, i) => {
    phase += (TURN * at(frequency, i / RATE)) / RATE;
    return Math.sin(phase) * at(level, i / RATE);
  });
}

const shaped = (sound: Sound, level: Curve): Sound =>
  sound.map((value, i) => value * at(level, i / RATE));

/** Rises in `attack` seconds and then dies away, down to a third every `decay` seconds. */
const struck =
  (decay: number, attack = 0.004) =>
  (seconds: number) =>
    Math.min(1, seconds / attack) * Math.exp(-seconds / decay);

/** Lets through what is around a frequency (`band`) or below it (`low`). */
function filter(sound: Sound, kind: 'low' | 'band', frequency: number, narrowness = 0.7): Sound {
  const angle = (TURN * frequency) / RATE;
  const alpha = Math.sin(angle) / (2 * narrowness);
  const cos = Math.cos(angle);
  const [b0, b1, b2] =
    kind === 'low' ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : [alpha, 0, -alpha];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return sound.map((x) => {
    const y = (b0! * x + b1! * x1 + b2! * x2 + 2 * cos * y1 - (1 - alpha) * y2) / (1 + alpha);
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

/** A small room, which takes the hardness off. */
function room(sound: Sound, amount: number, decay = 0.62): Sound {
  const wet = silence(sound.length / RATE);
  for (const [seconds, tone] of [
    [0.0297, 2600],
    [0.0371, 2200],
    [0.0411, 1900],
    [0.0437, 1700],
  ] as const) {
    const delay = Math.round(seconds * RATE);
    const line = Float64Array.from(sound);
    let last = 0;
    const soften = Math.exp((-TURN * tone) / RATE);
    for (let i = delay; i < line.length; i += 1) {
      last = line[i - delay]! * (1 - soften) + last * soften;
      line[i]! += last * decay;
    }
    mix(wet, line, 0, 0.25);
  }
  return sound.map((value, i) => value * (1 - amount) + wet[i]! * amount);
}

/** How the parts of a struck thing relate: pitch, strength, and how long they ring. */
type Body = readonly (readonly [ratio: number, level: number, ring: number])[];
const WOOD: Body = [
  [1, 1, 1],
  [3.93, 0.16, 0.3],
  [9.2, 0.05, 0.15],
];
const BELL: Body = [
  [1, 1, 1],
  [2.76, 0.28, 0.55],
  [5.4, 0.1, 0.28],
  [2, 0.12, 0.8],
];
const GONG: Body = [
  [1, 1, 1],
  [1.47, 0.55, 0.8],
  [2.09, 0.5, 0.6],
  [2.56, 0.3, 0.45],
  [3.39, 0.22, 0.32],
  [4.6, 0.12, 0.2],
];

function strike(body: Body, frequency: Curve, ring: number, attack?: number): Sound {
  const sound = silence(ring * 5);
  for (const [ratio, level, part] of body) {
    const pitch = (seconds: number) => at(frequency, seconds) * ratio;
    const loudness = struck(ring * part, attack);
    mix(
      sound,
      sine(ring * 5, pitch, (seconds) => level * loudness(seconds)),
    );
  }
  return sound;
}

/** Many small dull bursts, as of firecrackers a few streets away. */
function crackle(seconds: number, bursts: number, seed: number): Sound {
  const sound = silence(seconds + 0.15);
  const picks = noise((bursts * 3) / RATE, seed).map((value) => (value + 1) / 2);
  for (let burst = 0; burst < bursts; burst += 1) {
    const [place, loudness, tone] = picks.subarray(burst * 3) as unknown as [
      number,
      number,
      number,
    ];
    const pop = shaped(noise(0.12, seed + burst + 1), struck(0.022, 0.003));
    const dull = filter(filter(pop, 'low', 500 + 500 * tone), 'low', 1100);
    mix(sound, dull, place * seconds, 0.4 + 0.6 * loudness);
  }
  return sound;
}

/** A soft low call, breath included. */
function hoot(seconds: number, frequency: number, seed: number): Sound {
  const level = (now: number) => Math.sin(Math.PI * Math.min(1, now / seconds) ** 0.8) ** 1.4;
  const pitch = (now: number) =>
    frequency *
    (1 + 0.05 * Math.sin(Math.PI * (now / seconds))) *
    (1 + 0.006 * Math.sin(TURN * 6 * now));
  const call = mix(
    sine(seconds, pitch, level),
    sine(
      seconds,
      (now) => pitch(now) * 2,
      (now) => 0.09 * level(now),
    ),
  );
  return mix(
    call,
    shaped(filter(noise(seconds, seed), 'band', frequency * 1.6, 3), level),
    0,
    0.35,
  );
}

/** Old wood that sticks and slips, faster and faster. */
function creak(seconds: number, seed: number): Sound {
  const clicks = silence(seconds);
  const uneven = noise(seconds, seed);
  let phase = 0;
  for (let i = 0; i < clicks.length; i += 1) {
    const share = i / clicks.length;
    phase += (26 + 58 * share ** 1.5 + 9 * Math.sin(share * 11)) / RATE;
    if (phase < 1) continue;
    phase -= 1 + uneven[i]! * 0.12;
    clicks[i] = 1;
  }
  const wood = silence(seconds);
  for (const [frequency, narrowness, level] of [
    [410, 9, 1],
    [690, 11, 0.7],
    [1180, 13, 0.35],
  ] as const) {
    mix(wood, filter(clicks, 'band', frequency, narrowness), 0, level);
  }
  return shaped(filter(wood, 'low', 1300), (now) => Math.sin(Math.PI * (now / seconds)) ** 0.7);
}

const puff = (seconds: number, frequency: number, seed: number) =>
  shaped(filter(noise(seconds, seed), 'low', frequency), struck(seconds / 5, 0.02));

/** Several sounds, each with its start and its strength. */
function score(seconds: number, parts: readonly (readonly [Sound, number, number])[]): Sound {
  const sound = silence(seconds);
  for (const [part, start, gain] of parts) mix(sound, part, start, gain);
  return sound;
}

const bells = (
  seconds: number,
  notes: readonly (readonly [pitch: number, start: number, gain: number])[],
) =>
  score(
    seconds,
    notes.map(([pitch, start, gain]) => [strike(BELL, pitch, 0.26), start, gain] as const),
  );

const SOUNDS: Record<string, { level: number; make: () => Sound }> = {
  add: {
    level: CUE,
    make: () =>
      room(
        score(0.55, [
          [strike(WOOD, 587, 0.07), 0, 0.8],
          [strike(WOOD, 880, 0.08), 0.075, 0.6],
        ]),
        0.25,
      ),
  },
  remove: {
    level: CUE,
    make: () =>
      room(
        score(0.55, [
          [strike(WOOD, 494, 0.07), 0, 0.7],
          [strike(WOOD, 330, 0.09), 0.08, 0.7],
          [puff(0.3, 900, 3), 0.05, 0.25],
        ]),
        0.25,
      ),
  },
  'christmas-add': {
    level: CUE,
    make: () =>
      room(
        bells(1.1, [
          [1319, 0, 0.7],
          [1976, 0.09, 0.55],
        ]),
        0.35,
      ),
  },
  'christmas-remove': {
    level: CUE,
    make: () =>
      room(
        mix(
          bells(1.1, [
            [1319, 0, 0.55],
            [988, 0.1, 0.6],
          ]),
          puff(0.45, 1600, 9),
          0.06,
          0.35,
        ),
        0.35,
      ),
  },
  'christmas-greeting': {
    level: GREETING,
    make: () =>
      // Rises through a chord, falls back a step, and comes to rest.
      room(
        bells(4, [
          [784, 0, 0.6],
          [988, 0.21, 0.6],
          [1175, 0.42, 0.65],
          [1568, 0.63, 0.7],
          [1319, 1.05, 0.6],
          [1175, 1.26, 0.55],
          [1568, 1.68, 0.7],
          [784, 1.68, 0.5],
          [1976, 1.89, 0.35],
        ]),
        0.4,
        0.72,
      ),
  },
  'lunar-new-year-add': {
    level: CUE,
    make: () =>
      room(
        score(1.2, [
          [strike(WOOD, 740, 0.03), 0, 0.35],
          [strike(GONG, 392, 0.22, 0.008), 0.01, 0.7],
        ]),
        0.3,
      ),
  },
  'lunar-new-year-remove': {
    level: CUE,
    make: () =>
      room(
        shaped(crackle(0.5, 15, 41), (now) => Math.exp(-now / 0.4)),
        0.45,
      ),
  },
  'lunar-new-year-greeting': {
    level: GREETING,
    make: () =>
      room(
        score(4.2, [
          // The pitch of a struck gong settles.
          [strike(GONG, (now) => 147 * (1 + 0.05 * Math.exp(-now / 0.15)), 0.85, 0.02), 0, 1],
          [crackle(1.3, 34, 77), 0.9, 2.2],
          [strike(GONG, 294, 0.5, 0.012), 2.1, 0.4],
        ]),
        0.4,
        0.75,
      ),
  },
  'halloween-add': {
    level: CUE,
    make: () => room(mix(silence(0.8), hoot(0.42, 349, 5), 0.01), 0.4, 0.7),
  },
  'halloween-remove': {
    level: CUE,
    make: () => room(mix(silence(0.75), creak(0.5, 12)), 0.3),
  },
  'halloween-greeting': {
    level: GREETING,
    make: () => {
      const wind = filter(filter(noise(4.2, 21), 'band', 330, 2.2), 'low', 600);
      const gust = (now: number) =>
        Math.sin(Math.PI * (now / 4.2)) ** 2 * (1 + 0.3 * Math.sin(now * 3));
      return room(
        score(4.2, [
          [shaped(wind, gust), 0, 0.5],
          [hoot(0.3, 330, 5), 0.8, 0.5],
          [hoot(0.24, 330, 6), 1.2, 0.45],
          [hoot(0.85, 311, 7), 1.55, 0.75],
        ]),
        0.45,
        0.76,
      );
    },
  },
};

function ffmpeg(args: readonly string[], input: Buffer): string {
  const { status, stderr, error } = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', ...args], {
    input,
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`ffmpeg failed:\n${stderr}`);
  return String(stderr);
}

const RAW = ['-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0'];
const bytes = (sound: Sound) => Buffer.from(Float32Array.from(sound).buffer);

/** The loudest 400 ms. Silence around it gives short sounds a whole window. */
function loudness(sound: Sound): number {
  const padded = mix(silence(sound.length / RATE + 1), sound, 0.5);
  const report = ffmpeg([...RAW, '-af', 'ebur128', '-f', 'null', '-'], bytes(padded));
  return Math.max(...[...report.matchAll(/ M: *(-?[\d.]+)/g)].map(([, value]) => Number(value)));
}

function finish(sound: Sound, level: number): Sound {
  // Starts and ends in silence, or it would click.
  const [rise, fall] = [0.002 * RATE, 0.06 * RATE];
  const eased = sound.map(
    (value, i) => value * Math.min(1, i / rise, (sound.length - 1 - i) / fall),
  );
  const peak = eased.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const gain = Math.min(10 ** ((level - loudness(eased)) / 20), HIGHEST_PEAK / peak);
  return eased.map((value) => value * gain);
}

mkdirSync(FOLDER, { recursive: true });
let total = 0;
for (const [name, { level, make }] of Object.entries(SOUNDS)) {
  const file = `${FOLDER}${name}.mp3`;
  const sound = finish(make(), level);
  ffmpeg(
    [
      ...RAW,
      '-c:a',
      'libmp3lame',
      '-q:a',
      '6',
      '-map_metadata',
      '-1',
      '-id3v2_version',
      '0',
      '-y',
      file,
    ],
    bytes(sound),
  );
  const { size } = statSync(file);
  total += size;
  console.log(
    `${name.padEnd(26)} ${(sound.length / RATE).toFixed(2)} s  ${(size / 1024).toFixed(1)} KB`,
  );
}
console.log(`All together ${(total / 1024).toFixed(0)} KB`);
