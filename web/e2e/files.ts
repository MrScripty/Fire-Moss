import { randomBytes } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';

/** A plain-coloured PNG. `noise` makes it incompressible, to get a large file. */
export function png(width: number, height: number, noise = false): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  const random = noise ? randomBytes(rows.length) : null;
  for (let i = 0; i < rows.length; i += 1) {
    rows[i] = i % (width * 3 + 1) === 0 ? 0 : (random?.[i] ?? 90);
  }
  return encoded(width, height, 3, rows);
}

/** A PNG with a colour for each pixel: red, green, blue and how solid it is. */
export function painted(
  width: number,
  height: number,
  colourAt: (x: number, y: number) => readonly [number, number, number, number],
): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      rows.set(colourAt(x, y), y * (width * 4 + 1) + 1 + x * 4);
    }
  }
  return encoded(width, height, 4, rows);
}

/** `rows` has a zero before each row. */
function encoded(width: number, height: number, parts: 3 | 4, rows: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, parts === 4 ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A binary glTF file containing one red triangle. */
export function glb(): Buffer {
  const positions = Buffer.from(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      materials: [
        {
          doubleSided: true,
          pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 },
        },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [-1, -1, 0],
          max: [1, 1, 0],
        },
      ],
      bufferViews: [{ buffer: 0, byteLength: positions.length }],
      buffers: [{ byteLength: positions.length }],
    }),
  );
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, ' ')]);
  const section = (type: number, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  const body = Buffer.concat([section(0x4e4f534a, padded), section(0x004e4942, positions)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(body.length + 12, 8);
  return Buffer.concat([header, body]);
}

/** A cube, which has a far side. */
export const CUBE = `${[-1, 1]
  .flatMap((z) => [-1, 1].flatMap((y) => [-1, 1].map((x) => `v ${x} ${y} ${z}`)))
  .join('\n')}
f 5 6 8 7
f 2 1 3 4
f 1 5 7 3
f 6 2 4 8
f 7 8 4 3
f 1 2 6 5
`;

/** A stereo recording of one tone, `level` being its height from 0 to 1. */
export function wav(level: number, seconds = 3, pitch = 1000): Buffer {
  const rate = 48_000;
  const samples = Buffer.alloc(rate * seconds * 4);
  for (let i = 0; i < rate * seconds; i += 1) {
    const value = Math.round(level * 32_767 * Math.sin((2 * Math.PI * pitch * i) / rate));
    samples.writeInt16LE(value, i * 4);
    samples.writeInt16LE(value, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}
