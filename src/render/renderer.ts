/**
 * renderer.ts — TypeGPU/WebGPU vector-CRT renderer.
 *
 * Pipeline per frame:
 *   1. line pass      — instanced glowing beam segments → scene texture (HDR)
 *   2. phosphor pass  — persistent afterglow: P = max(P·decay, scene)
 *   3. bloom passes   — half-res downsample + separable blur
 *   4. composite pass — barrel distortion, scanlines, flicker, glitch,
 *                       vignette, grain, tone map → swapchain
 *
 * TypeGPU provides the root/device, typed uniform structs and WGSL resolution;
 * pipelines use auto bind-group layouts for robustness.
 */

import tgpu, { type TgpuRoot } from 'typegpu';
import * as d from 'typegpu/data';
import {
  AFTERGLOW_LEVELS,
  BLOOM_STRENGTH,
  CRT_BARREL,
  CRT_FLICKER_STRENGTH,
  CRT_GLITCH_CHANCE,
  CRT_SCANLINE_STRENGTH,
  CRT_VIGNETTE,
  RENDER_MAX_WIDTH,
  WORLD_H,
  WORLD_W,
} from '../config/tuning';
import { FLOATS_PER_SEG, type Gfx } from './gfx';

/** Per-frame effect settings (driven by the options screen). */
export interface RenderFx {
  afterglowLevel: number; // 0..3 (none..long)
  flicker: boolean;
  scanlines: boolean;
  glitches: boolean;
}

const MAX_SEGMENTS = 65536;

const ViewUniforms = d.struct({
  /** world→NDC: ndc = pos * scale + offset */
  scale: d.vec2f,
  offset: d.vec2f,
  /** pixels per world unit (for beam width) */
  pxPerUnit: d.f32,
  beamWidthPx: d.f32,
});

const CrtUniforms = d.struct({
  resolution: d.vec2f,
  time: d.f32,
  dt: d.f32,
  barrel: d.f32,
  scanline: d.f32,
  flicker: d.f32,
  vignette: d.f32,
  glitch: d.f32,
  bloom: d.f32,
  decayBase: d.f32,
  afterglowGain: d.f32,
});

// ---------------------------------------------------------------------------
// WGSL
// ---------------------------------------------------------------------------

const LINE_WGSL = /* wgsl */ `
struct ViewUniforms {
  scale: vec2f,
  offset: vec2f,
  pxPerUnit: f32,
  beamWidthPx: f32,
}

@group(0) @binding(0) var<uniform> view: ViewUniforms;
@group(0) @binding(1) var<storage, read> segs: array<f32>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) px: vec2f,       // fragment position in beam-local px space
  @location(1) p0: vec2f,       // segment endpoints in px space
  @location(2) p1: vec2f,
  @location(3) color: vec3f,
  @location(4) halfw: f32,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let base = ii * 10u;
  let p0w = vec2f(segs[base], segs[base + 1u]);
  let p1w = vec2f(segs[base + 2u], segs[base + 3u]);
  let color = vec3f(segs[base + 4u], segs[base + 5u], segs[base + 6u]);
  let intensity = segs[base + 7u];
  let widthMul = segs[base + 8u];

  // Work in pixel space so beam width is resolution-independent.
  let p0 = p0w * view.pxPerUnit;
  let p1 = p1w * view.pxPerUnit;
  var dir = p1 - p0;
  let len = length(dir);
  if (len < 0.0001) { dir = vec2f(1.0, 0.0); } else { dir = dir / len; }
  let nrm = vec2f(-dir.y, dir.x);

  let halfw = view.beamWidthPx * widthMul * 0.5;
  let ext = halfw * 5.0 + 1.5; // room for the glow halo

  // 6 vertices -> quad
  var corner: vec2f;
  switch (vi) {
    case 0u: { corner = p0 - dir * ext - nrm * ext; }
    case 1u: { corner = p1 + dir * ext - nrm * ext; }
    case 2u: { corner = p0 - dir * ext + nrm * ext; }
    case 3u: { corner = p1 + dir * ext - nrm * ext; }
    case 4u: { corner = p1 + dir * ext + nrm * ext; }
    default: { corner = p0 - dir * ext + nrm * ext; }
  }

  var out: VSOut;
  let world = corner / view.pxPerUnit;
  out.pos = vec4f(world * view.scale + view.offset, 0.0, 1.0);
  out.px = corner;
  out.p0 = p0;
  out.p1 = p1;
  out.color = color * intensity;
  out.halfw = halfw;
  return out;
}

fn distToSegment(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let ab = b - a;
  let denom = dot(ab, ab);
  if (denom < 0.0001) { return distance(p, a); }
  let t = clamp(dot(p - a, ab) / denom, 0.0, 1.0);
  return distance(p, a + ab * t);
}

@fragment
fn fs(in: VSOut) -> @location(0) vec4f {
  let dist = distToSegment(in.px, in.p0, in.p1);
  let t = dist / max(in.halfw, 0.25);
  // bright electron-beam core + soft phosphor halo
  let core = exp(-t * t * 2.6);
  let halo = 0.16 * exp(-t * 0.55);
  let v = core + halo;
  return vec4f(in.color * v, 1.0);
}
`;

const FULLSCREEN_VS = /* wgsl */ `
struct FSOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) vi: u32) -> FSOut {
  var out: FSOut;
  let xy = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  out.pos = vec4f(xy * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2f(xy.x, 1.0 - xy.y);
  return out;
}
`;

const PHOSPHOR_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> crt: CrtUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var prevPhosphor: texture_2d<f32>;
@group(0) @binding(3) var scene: texture_2d<f32>;

${FULLSCREEN_VS}

@fragment
fn fs(in: FSOut) -> @location(0) vec4f {
  let texel = 1.0 / crt.resolution;
  // slight spatial bleed makes trails feel like phosphor, not a screenshot ghost
  var prev = textureSample(prevPhosphor, samp, in.uv).rgb * 0.6;
  prev += textureSample(prevPhosphor, samp, in.uv + vec2f(texel.x, 0.0)).rgb * 0.1;
  prev += textureSample(prevPhosphor, samp, in.uv - vec2f(texel.x, 0.0)).rgb * 0.1;
  prev += textureSample(prevPhosphor, samp, in.uv + vec2f(0.0, texel.y)).rgb * 0.1;
  prev += textureSample(prevPhosphor, samp, in.uv - vec2f(0.0, texel.y)).rgb * 0.1;
  let cur = textureSample(scene, samp, in.uv).rgb;
  let decay = pow(crt.decayBase, crt.dt * 60.0);
  let phos = max(prev * decay, cur);
  return vec4f(phos, 1.0);
}
`;

const DOWNSAMPLE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> crt: CrtUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var scene: texture_2d<f32>;
@group(0) @binding(3) var phosphor: texture_2d<f32>;

${FULLSCREEN_VS}

@fragment
fn fs(in: FSOut) -> @location(0) vec4f {
  let s = textureSample(scene, samp, in.uv).rgb;
  let p = textureSample(phosphor, samp, in.uv).rgb * crt.afterglowGain;
  return vec4f(s + p, 1.0);
}
`;

const BLUR_WGSL = /* wgsl */ `
struct BlurParams {
  dir: vec2f, // (texelX, 0) or (0, texelY)
}

@group(0) @binding(0) var<uniform> blur: BlurParams;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;

${FULLSCREEN_VS}

@fragment
fn fs(in: FSOut) -> @location(0) vec4f {
  let w = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  var acc = textureSample(src, samp, in.uv).rgb * w[0];
  for (var i = 1; i < 5; i++) {
    let off = blur.dir * f32(i) * 1.6;
    acc += textureSample(src, samp, in.uv + off).rgb * w[i];
    acc += textureSample(src, samp, in.uv - off).rgb * w[i];
  }
  return vec4f(acc, 1.0);
}
`;

const COMPOSITE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> crt: CrtUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var scene: texture_2d<f32>;
@group(0) @binding(3) var phosphor: texture_2d<f32>;
@group(0) @binding(4) var bloomTex: texture_2d<f32>;

${FULLSCREEN_VS}

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn sampleAll(uv: vec2f) -> vec3f {
  let s = textureSample(scene, samp, uv).rgb;
  let p = textureSample(phosphor, samp, uv).rgb * crt.afterglowGain;
  let b = textureSample(bloomTex, samp, uv).rgb * crt.bloom;
  return s + p + b;
}

@fragment
fn fs(in: FSOut) -> @location(0) vec4f {
  // barrel distortion
  var c = in.uv * 2.0 - 1.0;
  let r2 = dot(c, c);
  c *= 1.0 + crt.barrel * r2;
  var uv = c * 0.5 + 0.5;

  // desync glitch: horizontal row displacement + rolling band
  if (crt.glitch > 0.001) {
    let row = floor(uv.y * 90.0);
    let n = hash12(vec2f(row, floor(crt.time * 47.0)));
    if (n > 1.0 - crt.glitch * 0.6) {
      uv.x += (hash12(vec2f(row, crt.time)) - 0.5) * crt.glitch * 0.35;
    }
    let band = fract(uv.y - crt.time * 0.8);
    if (band < crt.glitch * 0.12) {
      uv.x += (band - crt.glitch * 0.06) * 2.0;
    }
  }

  let inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);

  // chromatic aberration, stronger at the edges (and during glitches)
  let ab = (0.0009 + crt.glitch * 0.004) * (0.5 + r2);
  let dir = normalize(c + vec2f(0.0001));
  var col: vec3f;
  col.r = sampleAll(uv + dir * ab).r;
  col.g = sampleAll(uv).g;
  col.b = sampleAll(uv - dir * ab).b;

  // scanlines
  let scan = 1.0 - crt.scanline * (0.5 + 0.5 * sin(uv.y * crt.resolution.y * 3.14159));
  col *= scan;

  // flicker (per-frame brightness wobble)
  let fl = 1.0 - crt.flicker * (0.5 + 0.5 * sin(crt.time * 87.0) * hash12(vec2f(floor(crt.time * 60.0), 3.7)));
  col *= fl;

  // vignette
  let vig = 1.0 - crt.vignette * smoothstep(0.35, 1.45, r2);
  col *= vig;

  // subtle grain
  col += (hash12(uv * crt.resolution + crt.time * 61.0) - 0.5) * 0.025;

  // tone map (soft clip HDR beams)
  col = vec3f(1.0) - exp(-col * 1.35);

  return vec4f(col * inside, 1.0);
}
`;

// ---------------------------------------------------------------------------

/** Typed uniform buffers created through TypeGPU. */
function createTypedBuffers(root: TgpuRoot) {
  return {
    view: root.createBuffer(ViewUniforms).$usage('uniform'),
    crt: root.createBuffer(CrtUniforms).$usage('uniform'),
  };
}
type TypedBuffers = ReturnType<typeof createTypedBuffers>;

interface Target {
  tex: GPUTexture;
  view: GPUTextureView;
}

export class Renderer {
  readonly root: TgpuRoot;
  readonly device: GPUDevice;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: GPUCanvasContext;
  private readonly format: GPUTextureFormat;

  private readonly segBuffer: GPUBuffer;
  private readonly viewBuffer: TypedBuffers['view'];
  private readonly crtBuffer: TypedBuffers['crt'];
  private readonly blurHBuffer: GPUBuffer;
  private readonly blurVBuffer: GPUBuffer;
  private readonly sampler: GPUSampler;

  private linePipe!: GPURenderPipeline;
  private phosphorPipe!: GPURenderPipeline;
  private downPipe!: GPURenderPipeline;
  private blurPipe!: GPURenderPipeline;
  private compositePipe!: GPURenderPipeline;

  private scene!: Target;
  private phosphor: Target[] = [];
  private phosphorIdx = 0;
  private bloomA!: Target;
  private bloomB!: Target;

  private rw = 0;
  private rh = 0;
  private time = 0;
  private glitchAmt = 0;

  /** letterbox mapping: world units → canvas CSS pixels */
  private viewScale = 1;
  private viewOx = 0;
  private viewOy = 0;

  private constructor(root: TgpuRoot, canvas: HTMLCanvasElement) {
    this.root = root;
    this.device = root.device;
    this.canvas = canvas;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Could not create WebGPU canvas context');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });

    this.segBuffer = this.device.createBuffer({
      label: 'segments',
      size: MAX_SEGMENTS * FLOATS_PER_SEG * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const typed = createTypedBuffers(root);
    this.viewBuffer = typed.view;
    this.crtBuffer = typed.crt;
    this.blurHBuffer = this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.blurVBuffer = this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = this.device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    this.buildPipelines();
    this.resize();
  }

  static async create(canvas: HTMLCanvasElement): Promise<Renderer> {
    if (!('gpu' in navigator)) {
      throw new Error('WebGPU is not available in this browser');
    }
    const root = await tgpu.init();
    return new Renderer(root, canvas);
  }

  // -- setup ----------------------------------------------------------------

  private makeModule(code: string, label: string): GPUShaderModule {
    // tgpu.resolve emits the WGSL struct definition and rewrites references
    // in the template to the generated name, keeping TS and WGSL in sync.
    const resolved = code.includes('CrtUniforms')
      ? tgpu.resolve({ template: code, externals: { CrtUniforms } })
      : code;
    return this.device.createShaderModule({ label, code: resolved });
  }

  private buildPipelines(): void {
    const hdr: GPUTextureFormat = 'rgba16float';

    const lineModule = this.makeModule(LINE_WGSL, 'line');
    this.linePipe = this.device.createRenderPipeline({
      label: 'line',
      layout: 'auto',
      vertex: { module: lineModule, entryPoint: 'vs' },
      fragment: {
        module: lineModule,
        entryPoint: 'fs',
        targets: [
          {
            format: hdr,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    });

    const mk = (code: string, label: string, format: GPUTextureFormat): GPURenderPipeline => {
      const module = this.makeModule(code, label);
      return this.device.createRenderPipeline({
        label,
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
    };

    this.phosphorPipe = mk(PHOSPHOR_WGSL, 'phosphor', hdr);
    this.downPipe = mk(DOWNSAMPLE_WGSL, 'downsample', hdr);
    this.blurPipe = mk(BLUR_WGSL, 'blur', hdr);
    this.compositePipe = mk(COMPOSITE_WGSL, 'composite', this.format);
  }

  private makeTarget(w: number, h: number, label: string): Target {
    const tex = this.device.createTexture({
      label,
      size: { width: w, height: h },
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return { tex, view: tex.createView() };
  }

  /** (Re)create render targets to match the canvas size. */
  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // fall back to the viewport if layout hasn't produced a size yet
    const cw = this.canvas.clientWidth || window.innerWidth || 1280;
    const ch = this.canvas.clientHeight || window.innerHeight || 800;
    let w = Math.max(2, Math.floor(cw * dpr));
    let h = Math.max(2, Math.floor(ch * dpr));
    if (w > RENDER_MAX_WIDTH) {
      h = Math.floor((h * RENDER_MAX_WIDTH) / w);
      w = RENDER_MAX_WIDTH;
    }
    if (w === this.rw && h === this.rh) return;
    this.rw = w;
    this.rh = h;
    this.canvas.width = w;
    this.canvas.height = h;

    this.scene?.tex.destroy();
    this.phosphor.forEach((p) => p.tex.destroy());
    this.bloomA?.tex.destroy();
    this.bloomB?.tex.destroy();

    this.scene = this.makeTarget(w, h, 'scene');
    this.phosphor = [this.makeTarget(w, h, 'phosphorA'), this.makeTarget(w, h, 'phosphorB')];
    const bw = Math.max(2, w >> 1);
    const bh = Math.max(2, h >> 1);
    this.bloomA = this.makeTarget(bw, bh, 'bloomA');
    this.bloomB = this.makeTarget(bw, bh, 'bloomB');

    this.device.queue.writeBuffer(this.blurHBuffer, 0, new Float32Array([1.0 / bw, 0, 0, 0]));
    this.device.queue.writeBuffer(this.blurVBuffer, 0, new Float32Array([0, 1.0 / bh, 0, 0]));

    // letterbox: fit WORLD_W x WORLD_H into the canvas
    const worldAspect = WORLD_W / WORLD_H;
    const canvasAspect = w / h;
    if (canvasAspect > worldAspect) {
      this.viewScale = h / WORLD_H;
    } else {
      this.viewScale = w / WORLD_W;
    }
    this.viewOx = (w - WORLD_W * this.viewScale) / 2;
    this.viewOy = (h - WORLD_H * this.viewScale) / 2;
  }

  private captureRequest: ((url: string) => void) | null = null;

  /**
   * Resolve with a PNG dataURL of the next rendered frame (E2E/screenshot
   * tooling — WebGPU canvases return blank from toDataURL directly).
   */
  captureNextFrame(): Promise<string> {
    return new Promise((resolve) => {
      this.captureRequest = resolve;
    });
  }

  private encodeCapture(enc: GPUCommandEncoder, tex: GPUTexture): void {
    const resolve = this.captureRequest;
    if (!resolve) return;
    this.captureRequest = null;
    const bpr = Math.ceil((tex.width * 4) / 256) * 256;
    const buf = this.device.createBuffer({
      size: bpr * tex.height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, {
      width: tex.width,
      height: tex.height,
    });
    const w = tex.width;
    const h = tex.height;
    const bgra = this.format === 'bgra8unorm';
    // must not map until after queue.submit — render() invokes this callback
    this.pendingMap = (): void => void buf.mapAsync(GPUMapMode.READ).then(() => {
      const src = new Uint8Array(buf.getMappedRange());
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const c2d = canvas.getContext('2d')!;
      const img = c2d.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const si = y * bpr + x * 4;
          const di = (y * w + x) * 4;
          img.data[di] = src[bgra ? si + 2 : si];
          img.data[di + 1] = src[si + 1];
          img.data[di + 2] = src[bgra ? si : si + 2];
          img.data[di + 3] = 255;
        }
      }
      c2d.putImageData(img, 0, 0);
      buf.unmap();
      buf.destroy();
      resolve(canvas.toDataURL('image/png'));
    });
  }

  private pendingMap: (() => void) | null = null;

  /** Kick a desync glitch (game events call this; also fires randomly). */
  triggerGlitch(strength = 1): void {
    this.glitchAmt = Math.min(1.5, Math.max(this.glitchAmt, strength));
  }

  /** Convert client (CSS pixel) coordinates to world coordinates. */
  screenToWorld(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * this.rw;
    const py = ((clientY - rect.top) / rect.height) * this.rh;
    const wx = (px - this.viewOx) / this.viewScale;
    const wy = WORLD_H - (py - this.viewOy) / this.viewScale;
    return [wx, wy];
  }

  // -- frame ----------------------------------------------------------------

  render(gfx: Gfx, dt: number, fx: RenderFx): void {
    this.resize();
    this.time += dt;

    // random desync glitches; decays quickly
    if (fx.glitches && Math.random() < CRT_GLITCH_CHANCE) {
      this.glitchAmt = Math.max(this.glitchAmt, 0.35 + Math.random() * 0.5);
    }
    this.glitchAmt = Math.max(0, this.glitchAmt - dt * 2.4);

    const segCount = Math.min(gfx.count, MAX_SEGMENTS);
    if (segCount > 0) {
      this.device.queue.writeBuffer(
        this.segBuffer,
        0,
        gfx.data.buffer,
        0,
        segCount * FLOATS_PER_SEG * 4,
      );
    }

    // world→NDC for the scene texture (which matches canvas letterboxing)
    const sx = ((this.viewScale * 2) / this.rw);
    const sy = ((this.viewScale * 2) / this.rh);
    this.viewBuffer.write({
      scale: d.vec2f(sx, sy),
      offset: d.vec2f((this.viewOx * 2) / this.rw - 1, (this.viewOy * 2) / this.rh - 1),
      pxPerUnit: this.viewScale,
      beamWidthPx: Math.max(1.6, this.rh / 420),
    });

    const decayBase = AFTERGLOW_LEVELS[Math.max(0, Math.min(3, fx.afterglowLevel))];
    this.crtBuffer.write({
      resolution: d.vec2f(this.rw, this.rh),
      time: this.time,
      dt,
      barrel: CRT_BARREL,
      scanline: fx.scanlines ? CRT_SCANLINE_STRENGTH : 0,
      flicker: fx.flicker ? CRT_FLICKER_STRENGTH : 0,
      vignette: CRT_VIGNETTE,
      glitch: fx.glitches ? this.glitchAmt : 0,
      bloom: BLOOM_STRENGTH,
      decayBase,
      afterglowGain: decayBase > 0 ? 0.55 : 0,
    });

    const enc = this.device.createCommandEncoder();
    const viewGpuBuf = this.root.unwrap(this.viewBuffer);
    const crtGpuBuf = this.root.unwrap(this.crtBuffer);

    // 1. line pass → scene
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          { view: this.scene.view, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
        ],
      });
      if (segCount > 0) {
        pass.setPipeline(this.linePipe);
        pass.setBindGroup(
          0,
          this.device.createBindGroup({
            layout: this.linePipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: viewGpuBuf } },
              { binding: 1, resource: { buffer: this.segBuffer } },
            ],
          }),
        );
        pass.draw(6, segCount);
      }
      pass.end();
    }

    // 2. phosphor ping-pong
    const prev = this.phosphor[this.phosphorIdx];
    const next = this.phosphor[1 - this.phosphorIdx];
    this.phosphorIdx = 1 - this.phosphorIdx;
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: next.view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
      });
      pass.setPipeline(this.phosphorPipe);
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.phosphorPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: crtGpuBuf } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: prev.view },
            { binding: 3, resource: this.scene.view },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }

    // 3. bloom: downsample scene+phosphor → blur H → blur V
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: this.bloomA.view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
      });
      pass.setPipeline(this.downPipe);
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.downPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: crtGpuBuf } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: this.scene.view },
            { binding: 3, resource: next.view },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }
    const blur = (src: Target, dst: Target, dirBuf: GPUBuffer): void => {
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: dst.view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }],
      });
      pass.setPipeline(this.blurPipe);
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.blurPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: dirBuf } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: src.view },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    };
    blur(this.bloomA, this.bloomB, this.blurHBuffer);
    blur(this.bloomB, this.bloomA, this.blurVBuffer);

    // 4. composite → canvas
    const swapTex = this.context.getCurrentTexture();
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: swapTex.createView(),
            loadOp: 'clear',
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(this.compositePipe);
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.compositePipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: crtGpuBuf } },
            { binding: 1, resource: this.sampler },
            { binding: 2, resource: this.scene.view },
            { binding: 3, resource: next.view },
            { binding: 4, resource: this.bloomA.view },
          ],
        }),
      );
      pass.draw(3);
      pass.end();
    }

    this.encodeCapture(enc, swapTex);
    this.device.queue.submit([enc.finish()]);
    const pm = this.pendingMap;
    this.pendingMap = null;
    pm?.();
  }
}
