/**
 * Applies light and colour to a drawing surface, on the graphics card where that
 * is possible. It works in tiles, since browsers limit how large a surface the
 * graphics card can have, and reduce larger ones without saying so.
 */
import type { Rect } from '../../canvas/geometry';
import { applyCube, CELLS, cubeOf, LUMA, sharpen, type Adjust } from './adjust';
import { canvasOf, contextOf } from './surface';

const TILE = 2048;
/** Without a graphics card, in smaller pieces, so that the page stays usable. */
const SMALL_TILE = 512;

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 at;
void main() {
  at = corner;
  gl_Position = vec4(corner.x * 2. - 1., 1. - corner.y * 2., 0., 1.);
}`;

/** The same as \`applyCube\`. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D picture;
uniform sampler3D cube;
uniform vec2 around;
uniform float amount;
in vec2 at;
out vec4 color;
const float CELLS = ${CELLS}.;
const vec3 LUMA = vec3(${LUMA.join(', ')});
float light(float own, float x, float y) {
  vec4 other = texture(picture, at + around * vec2(x, y));
  return mix(own, dot(other.rgb, LUMA), other.a);
}
void main() {
  vec4 pixel = texture(picture, at);
  if (amount > 0.) {
    float own = dot(pixel.rgb, LUMA);
    float near = own * 4.
      + 2. * (light(own, 0., -1.) + light(own, 0., 1.) + light(own, -1., 0.) + light(own, 1., 0.))
      + light(own, -1., -1.) + light(own, 1., -1.) + light(own, -1., 1.) + light(own, 1., 1.);
    pixel.rgb = clamp(pixel.rgb + amount * (own - near / 16.), 0., 1.);
  }
  vec3 result = texture(cube, (pixel.rgb * (CELLS - 1.) + .5) / CELLS).rgb;
  color = vec4(clamp(result, 0., 1.) * pixel.a, pixel.a);
}`;

type Cube = ReturnType<typeof cubeOf>;

/** The graphics card, set up for the one thing it does here. */
class Card {
  readonly canvas = document.createElement('canvas');
  #gl: WebGL2RenderingContext;
  #cube: Cube | null = null;
  #places: Record<'around' | 'amount', WebGLUniformLocation | null>;

  /** Throws when there is none that can do it. */
  constructor() {
    const gl = this.canvas.getContext('webgl2', {
      depth: false,
      antialias: false,
      // Browsers can imitate a graphics card, which takes longer than doing without.
      failIfMajorPerformanceCaveat: true,
    });
    if (!gl) throw new Error('There is none that can do it');
    this.#gl = gl;
    const program = gl.createProgram();
    for (const [type, code] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const reason = gl.getProgramInfoLog(program) ?? '';
      this.release();
      throw new Error(`The graphics card did not accept the program. ${reason}`);
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    for (const [unit, target, name] of [
      [0, gl.TEXTURE_2D, 'picture'],
      [1, gl.TEXTURE_3D, 'cube'],
    ] as const) {
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, gl.createTexture());
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
        gl.texParameteri(target, side, gl.CLAMP_TO_EDGE);
      }
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    const place = (name: string) => gl.getUniformLocation(program, name);
    this.#places = { around: place('around'), amount: place('amount') };
  }

  get lost(): boolean {
    return this.#gl.isContextLost();
  }

  /** Draws the adjusted tile into the top left corner of `canvas`. */
  draw(tile: HTMLCanvasElement, cube: Cube, amount: number, radius: number): void {
    const gl = this.#gl;
    // Growing only: every change of the size gives up the memory and takes new.
    if (this.canvas.width < tile.width) this.canvas.width = tile.width;
    if (this.canvas.height < tile.height) this.canvas.height = tile.height;
    if (this.#cube !== cube) {
      this.#cube = cube;
      gl.activeTexture(gl.TEXTURE1);
      const { TEXTURE_3D, RGBA16F, RGBA, FLOAT } = gl;
      gl.texImage3D(TEXTURE_3D, 0, RGBA16F, CELLS, CELLS, CELLS, 0, RGBA, FLOAT, cube);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, tile);
    // The first row of the canvas is the last one for the graphics card.
    gl.viewport(0, this.canvas.height - tile.height, tile.width, tile.height);
    gl.uniform2f(this.#places.around, radius / tile.width, radius / tile.height);
    gl.uniform1f(this.#places.amount, amount);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Browsers allow only a few of these at a time, and 3D models on the board need one. */
  release(): void {
    this.#gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.width = this.canvas.height = 1;
  }
}

export class Toner {
  /** Null without a graphics card that can do it. */
  #card: Card | null = null;
  #tried = false;
  #tile = canvasOf(1, 1);
  #cube: { adjust: Adjust; cube: Cube } | null = null;

  /** Whether it keeps up with a slider at full size. */
  get fast(): boolean {
    return this.#ready() !== null;
  }

  #ready(): Card | null {
    if (this.#card?.lost) this.#card = null;
    if (!this.#tried) {
      this.#tried = true;
      try {
        this.#card = new Card();
      } catch (error) {
        console.info('Adjusting without the graphics card', error);
      }
    }
    return this.#card;
  }

  /** `from`, or a part of it, adjusted, on a surface of its own. */
  tone(from: HTMLCanvasElement, adjust: Adjust, radius: number, part = wholeOf(from)) {
    const result = canvasOf(part.w, part.h);
    for (const tile of this.#tiles(part, radius))
      this.#one(from, result, adjust, radius, part, tile);
    return result;
  }

  /** The same for large ones, with a chance for the page to react in between. */
  async toneSlowly(from: HTMLCanvasElement, adjust: Adjust, radius: number, part: Rect) {
    const result = canvasOf(part.w, part.h);
    for (const tile of this.#tiles(part, radius)) {
      this.#one(from, result, adjust, radius, part, tile);
      await new Promise((resolve) => setTimeout(resolve));
    }
    return result;
  }

  *#tiles(part: Rect, radius: number): Generator<Rect> {
    const side = (this.fast ? TILE : SMALL_TILE) - 2 * Math.ceil(radius);
    for (let y = 0; y < part.h; y += side) {
      for (let x = 0; x < part.w; x += side) {
        yield { x, y, w: Math.min(side, part.w - x), h: Math.min(side, part.h - y) };
      }
    }
  }

  #one(
    from: HTMLCanvasElement,
    to: HTMLCanvasElement,
    adjust: Adjust,
    radius: number,
    part: Rect,
    tile: Rect,
  ): void {
    // Sharpness looks at the pixels around, also at those of the next tile.
    const margin = Math.ceil(radius);
    const left = Math.max(0, part.x + tile.x - margin);
    const top = Math.max(0, part.y + tile.y - margin);
    const right = Math.min(from.width, part.x + tile.x + tile.w + margin);
    const bottom = Math.min(from.height, part.y + tile.y + tile.h + margin);
    const [w, h] = [right - left, bottom - top];
    this.#tile.width = w;
    this.#tile.height = h;
    const card = this.#ready();
    const context = contextOf(this.#tile, card === null);
    context.drawImage(from, left, top, w, h, 0, 0, w, h);

    if (this.#cube?.adjust !== adjust) this.#cube = { adjust, cube: cubeOf(adjust) };
    const { cube } = this.#cube;
    let result = this.#tile;
    if (card) {
      card.draw(this.#tile, cube, sharpen(adjust), radius);
      // What was drawn is lost with it, so the other way does this tile again.
      if (!card.lost) result = card.canvas;
    }
    if (result === this.#tile) {
      const pixels = context.getImageData(0, 0, w, h);
      applyCube(pixels, cube, sharpen(adjust), radius);
      context.putImageData(pixels, 0, 0);
    }
    const [x, y] = [part.x + tile.x - left, part.y + tile.y - top];
    contextOf(to).drawImage(result, x, y, tile.w, tile.h, tile.x, tile.y, tile.w, tile.h);
  }

  release(): void {
    this.#card?.release();
    this.#card = null;
    // Nothing should start it again.
    this.#tried = true;
  }
}

const wholeOf = ({ width, height }: HTMLCanvasElement): Rect => ({
  x: 0,
  y: 0,
  w: width,
  h: height,
});
