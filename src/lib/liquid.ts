/**
 * The glass and water of the map, drawn on the graphics card: one quad per tile, shaded
 * per pixel. Names and sizes are drawn over it on a plain canvas by `paint.ts`.
 *
 * The rule that keeps text readable is held here too: above the waterline a tile is only
 * ever a mix of its own tested colours (top, bottom, light) plus the pointer's light, which
 * is capped at HOVER_LIFT. Everything brighter happens in the water, under the text.
 */
import { isOpen, type Tile } from "./layout";
import { ease, inset, radius, seedOf, waterShape, type Pointer } from "./paint";
import { HOVER_LIFT, parseHex, tileColor, type Theme } from "./tokens";

const VERT = `#version 300 es
layout(location=0) in vec2 a_pos;
layout(location=1) in vec4 a_rect;
layout(location=2) in vec3 a_top;
layout(location=3) in vec3 a_bottom;
layout(location=4) in vec3 a_light;
layout(location=5) in vec3 a_edge;
layout(location=6) in vec4 a_misc;
layout(location=7) in vec2 a_live;
uniform vec2 u_res;
out vec2 v_p;
flat out vec4 v_rect;
flat out vec3 v_top;
flat out vec3 v_bottom;
flat out vec3 v_light;
flat out vec3 v_edge;
flat out vec4 v_misc;
flat out vec2 v_live;
void main() {
  // One point wider than the tile on each side, so its edge can be smoothed.
  v_p = a_pos * (a_rect.zw + 2.0) - 1.0;
  vec2 at = (a_rect.xy + v_p) / u_res * 2.0 - 1.0;
  gl_Position = vec4(at.x, -at.y, 0.0, 1.0);
  v_rect = a_rect; v_top = a_top; v_bottom = a_bottom; v_light = a_light; v_edge = a_edge;
  v_misc = a_misc; v_live = a_live;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 v_p;
flat in vec4 v_rect;
flat in vec3 v_top;
flat in vec3 v_bottom;
flat in vec3 v_light;
flat in vec3 v_edge;
flat in vec4 v_misc;
flat in vec2 v_live;
uniform float u_clock;
uniform float u_dark;
uniform float u_px;
uniform float u_lift;
uniform vec2 u_pointer;
out vec4 o;

const float TAU = 6.28318530718;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// How far below the top of the tile the water's surface lies at x.
float surface(float x, float lead) {
  vec2 size = v_rect.zw;
  float seed = v_misc.x, e = v_live.x;
  float calm = min(size.y * 0.06, 14.0);
  float swell = min(size.y * 0.045, 11.0);
  float u = x * TAU / max(140.0, size.x * 1.25);
  // The pointer presses the surface down where it is; the water it moves rises either side.
  float d = (x + v_rect.x - u_pointer.x) / clamp(size.x * 0.12, 14.0, 54.0);
  float wake = v_live.y * min(18.0, size.y * 0.08) * (1.0 - d * d) * exp(-0.5 * d * d);
  return v_misc.y - e * size.y * 0.03 + e * wake + calm * sin(u + seed + lead)
    + e * swell * (sin(u / 0.62 - u_clock * 2.4 + seed * 1.7 + lead)
      + 0.5 * sin(u / 0.37 + u_clock * 1.5 + lead)
      + 0.18 * sin(u / 0.17 - u_clock * 4.1 + seed * 3.0));
}

void main() {
  vec2 size = v_rect.zw;
  vec2 p = v_p;
  float e = v_live.x;
  float small = min(size.x, size.y);
  float dist = box(p - size * 0.5, size * 0.5, v_misc.z);
  float cover = clamp(0.5 - dist / u_px, 0.0, 1.0);
  if (cover <= 0.0) discard;
  float inside = max(-dist, 0.0);
  float down = clamp(p.y / size.y, 0.0, 1.0);
  vec3 white = vec3(1.0);

  // Glass, lit from below: deep where the name sits, the light pooling at the foot.
  vec3 col = mix(v_top, v_bottom, down);
  float roomy = smoothstep(40.0, 70.0, size.x) * smoothstep(30.0, 50.0, size.y);
  vec2 g = (p - vec2(size.x * 0.6, size.y * 1.04)) / max(size.x * 0.85, size.y);
  col = mix(col, v_light, clamp(1.0 - length(g), 0.0, 1.0) * roomy);
  // The walls are a little deeper than the middle.
  col = mix(col, v_top, 0.22 * exp(-inside / (small * 0.05 + 3.0)) * roomy);

  float level = v_misc.y;
  if (level > 0.0) {
    float aa = max(u_px, 0.75);
    float lip = clamp(size.x * 0.018 + 2.5, 2.0, 9.0);
    float calm = min(size.y * 0.06, 14.0);
    float front = surface(p.x, 0.0);
    float slope = surface(p.x + 1.0, 0.0) - front;
    float back = min(surface(p.x + 23.0, 0.5) - lip, front - 0.4 * lip);
    float far = surface(p.x, 2.1) - calm * 0.9;
    float dy = p.y - front;
    float wet = smoothstep(-aa, aa, dy);
    float q = max(dy, 0.0) / max(size.y - level, 1.0);

    // The far swell, a veil behind the surface.
    col = mix(col, white, mix(0.33, 0.07, u_dark) * smoothstep(-aa, aa, p.y - far) * (1.0 - wet));

    // The water: brightest at the surface, clearing toward the foot.
    vec3 tint = mix(mix(v_bottom, v_edge, 0.42), mix(v_light, white, 0.1), u_dark);
    float body = (mix(0.5, 0.5, u_dark) + 0.3 * e) * exp(-q * 2.6) + 0.07;
    vec3 water = mix(col, tint, body);
    // Light moving through it. At rest the pattern is still.
    vec2 at = vec2((p.x + v_misc.x * 40.0) * 0.022, dy * 0.05);
    float calmLight = noise(at * vec2(1.0, 1.7) + 3.0);
    float stirred = noise(at + vec2(u_clock * 0.35, -u_clock * 0.5) + noise(at * 2.3 - u_clock * 0.4));
    float caustic = smoothstep(0.5, 0.9, mix(calmLight, stirred, e));
    water = mix(water, white, caustic * exp(-q * 2.2) * (0.07 + 0.11 * e) * smoothstep(60.0, 130.0, small));
    // Stirred water carries a few bubbles up.
    if (e > 0.0 && small > 70.0) {
      vec2 cell = vec2(p.x, dy + u_clock * 16.0) / 26.0;
      vec2 id = floor(cell);
      float pick = hash(id + v_misc.x);
      vec2 c = (fract(cell) - vec2(0.2 + 0.6 * hash(id + 7.3), 0.5)) * 26.0;
      float dot_ = 1.0 - smoothstep(0.6 + pick, 1.4 + pick, length(c));
      water = mix(water, white, dot_ * step(0.82, pick) * 0.4 * e * smoothstep(2.0, 12.0, dy) * exp(-q * 1.6));
    }
    col = mix(col, water, wet);

    // The surface between its far edge and its near one, catching the light.
    float s = p.x / size.x;
    float sheen = s < 0.45 ? mix(1.0, 0.35, s / 0.45) : mix(0.35, 0.8, (s - 0.45) / 0.55);
    float band = smoothstep(-aa, aa, p.y - back) * (1.0 - wet);
    col = mix(col, white, band * sheen * mix(0.75, 0.34 + 0.2 * e, u_dark));

    // The near edge: a soft band of light, then a fine bright line.
    float away = abs(dy) / sqrt(1.0 + slope * slope);
    col = mix(col, white, exp(-away / 2.4) * mix(0.4, 0.16 + 0.12 * e, u_dark));
    col = mix(col, white, (1.0 - smoothstep(0.35, 0.35 + aa, away)) * mix(0.95, 0.72 + 0.28 * e, u_dark));
  }

  // The light under the pointer.
  float reach = clamp(max(size.x, size.y) * 0.6, 70.0, 280.0);
  float near = clamp(1.0 - length(p + v_rect.xy - u_pointer) / reach, 0.0, 1.0);
  col = mix(col, white, u_lift * e * v_live.y * near * step(30.0, small));

  // A hairline that catches the light along the top edge.
  float rim = (1.0 - smoothstep(0.2, 1.3, inside)) * step(14.0, small);
  float catches = down < 0.55 ? mix(1.0, 0.19, down / 0.55) : mix(0.19, 0.44, (down - 0.55) / 0.45);
  col = mix(col, v_edge, rim * catches * mix(0.55, 0.75, u_dark));

  o = vec4(col * cover, cover);
}`;

/** Floats per tile that change only with the tiles: rect, four colours, seed/level/radius. */
const FIXED = 20;

export interface LiquidFrame {
  /** How far each tile is into its hover, 0 to 1. */
  lit: Map<number, number>;
  hover: number;
  pointer: Pointer | null;
  /** Seconds of motion so far. It stands still while nothing moves. */
  clock: number;
}

function shader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  return s;
}

export class Liquid {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private fixed: WebGLBuffer;
  private moving: WebGLBuffer;
  private live = new Float32Array(0);
  /** Where each tile sits in the buffers, or -1 if it is not drawn here. */
  private slot = new Int32Array(0);
  private count = 0;
  private dark = true;
  private uniform: Record<string, WebGLUniformLocation | null> = {};

  /** Throws when the machine cannot do this; the map then draws its tiles on the canvas. */
  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, shader(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link");
    this.program = program;
    for (const name of ["u_res", "u_clock", "u_dark", "u_px", "u_lift", "u_pointer"]) this.uniform[name] = gl.getUniformLocation(program, name);

    const corners = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.fixed = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fixed);
    let offset = 0;
    for (const [location, width] of [[1, 4], [2, 3], [3, 3], [4, 3], [5, 3], [6, 4]]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, width, gl.FLOAT, false, FIXED * 4, offset * 4);
      gl.vertexAttribDivisor(location, 1);
      offset += width;
    }
    this.moving = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.moving);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(7, 1);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Whether this tile's body is drawn here: every top-level tile that stands for data. */
  static draws(t: Tile): boolean {
    const kind = t.node.t;
    return t.depth === 0 && kind !== "x" && kind !== "c" && kind !== "v";
  }

  set(tiles: Tile[], theme: Theme) {
    const gl = this.gl;
    this.dark = theme === "dark";
    this.slot = new Int32Array(tiles.length).fill(-1);
    const data = new Float32Array(tiles.length * FIXED);
    let n = 0;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (!Liquid.draws(t)) continue;
      const g = inset(t);
      const w = t.w - g * 2;
      const h = t.h - g * 2;
      if (w <= 0 || h <= 0) continue;
      const c = tileColor(t.node.k, t.depth, theme);
      const shape = isOpen(tiles, i) ? null : waterShape(w, h);
      const at = n * FIXED;
      data.set([t.x + g, t.y + g, w, h], at);
      data.set(parseHex(c.top), at + 4);
      data.set(parseHex(c.bottom), at + 7);
      data.set(parseHex(c.light), at + 10);
      data.set(parseHex(c.edge), at + 13);
      data.set([seedOf(t.node.n), shape ? shape.level : -1, radius(t), 0], at + 16);
      this.slot[i] = n++;
    }
    this.count = n;
    this.live = new Float32Array(n * 2);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fixed);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * FIXED), gl.STATIC_DRAW);
  }

  /** `w` and `h` are the size of the map in points. */
  draw(w: number, h: number, frame: LiquidFrame) {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.count === 0 || w === 0) return;
    this.live.fill(0);
    for (const [i, raw] of frame.lit) {
      const at = this.slot[i] ?? -1;
      if (at < 0) continue;
      this.live[at * 2] = ease(raw);
      this.live[at * 2 + 1] = i === frame.hover && frame.pointer ? 1 : 0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.moving);
    gl.bufferData(gl.ARRAY_BUFFER, this.live, gl.DYNAMIC_DRAW);
    gl.useProgram(this.program);
    gl.uniform2f(this.uniform.u_res, w, h);
    gl.uniform1f(this.uniform.u_clock, frame.clock);
    gl.uniform1f(this.uniform.u_dark, this.dark ? 1 : 0);
    gl.uniform1f(this.uniform.u_px, w / canvas.width);
    gl.uniform1f(this.uniform.u_lift, HOVER_LIFT);
    gl.uniform2f(this.uniform.u_pointer, frame.pointer?.x ?? -1e4, frame.pointer?.y ?? -1e4);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
  }
}
