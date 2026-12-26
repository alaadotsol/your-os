import type { BrainEdgeRelation, BrainGraphNode, BrainLobeId, BrainNodeKind } from '../types'
import {
  buildBrainAtlasLayout,
  computeEdgeBezierControls,
  getAnatomicalBrainMesh,
  LOBE_META,
  LOBE_ORDER,
  RELATION_COLORS_DARK,
  RELATION_COLORS_LIGHT,
  type AnatomicalMeshData,
  type BrainAtlasLayout,
} from './brainAtlasGeometry'
import type { BrainGraphPayload } from '../types'

export type BrainPathwayMode = 'all' | 'focused' | 'pulse'
export type BrainLayerFilter =
  | 'all'
  | 'ideas'
  | 'voice'
  | 'entities'
  | 'recommendations'
  | 'anticipation'
  | 'rules'

export interface BrainAtlasCallbacks {
  onSelectNode?: (nodeId: string | null) => void
  onHoverNode?: (nodeId: string | null) => void
  onRendererReady?: (backend: 'webgl2' | 'canvas2d') => void
}

export interface BrainAtlasStateOptions {
  activeLobe: BrainLobeId | 'all'
  layerFilter: BrainLayerFilter
  searchQuery: string
  selectedNodeId: string | null
  highlightedNeighborId: string | null
  showLabels: boolean
  autoRotate: boolean
  pathwayMode: BrainPathwayMode
  showShell: boolean
}

interface ThemeColors {
  isLight: boolean
  bg: [number, number, number]
  text: string
  textMuted: string
  pillBg: string
  pillBorder: string
  accent: [number, number, number]
  shellBase: [number, number, number]
  shellRim: [number, number, number]
}

function parseHexOrRgb(raw: string, fallback: [number, number, number]): [number, number, number] {
  const s = (raw || '').trim()
  if (!s) return fallback
  if (s.startsWith('#')) {
    const h = s.slice(1)
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16) / 255,
        parseInt(h[1] + h[1], 16) / 255,
        parseInt(h[2] + h[2], 16) / 255,
      ]
    }
    if (h.length >= 6) {
      return [
        parseInt(h.slice(0, 2), 16) / 255,
        parseInt(h.slice(2, 4), 16) / 255,
        parseInt(h.slice(4, 6), 16) / 255,
      ]
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i)
  if (m) {
    return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255]
  }
  return fallback
}

function readLiveTheme(): ThemeColors {
  if (typeof window === 'undefined') {
    return {
      isLight: false,
      bg: [0.059, 0.059, 0.067],
      text: '#f4f4f5',
      textMuted: '#a1a1b0',
      pillBg: 'rgba(20, 20, 24, 0.88)',
      pillBorder: 'rgba(255, 255, 255, 0.14)',
      accent: [0.66, 0.33, 0.97],
      shellBase: [0.34, 0.36, 0.44],
      shellRim: [0.76, 0.78, 0.88],
    }
  }
  const st = getComputedStyle(document.documentElement)
  const bg = parseHexOrRgb(st.getPropertyValue('--bg-card'), [0.094, 0.094, 0.11])
  const accent = parseHexOrRgb(st.getPropertyValue('--accent-brand'), [0.66, 0.33, 0.97])
  const text = st.getPropertyValue('--text').trim() || '#f4f4f5'
  const textMuted = st.getPropertyValue('--text-muted').trim() || '#a1a1b0'
  const lum = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]
  const isLight = lum > 0.52
  return {
    isLight,
    bg,
    text,
    textMuted,
    pillBg: isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(18, 18, 22, 0.88)',
    pillBorder: isLight ? 'rgba(24, 24, 27, 0.14)' : 'rgba(255, 255, 255, 0.14)',
    accent,
    shellBase: isLight ? [0.42, 0.44, 0.52] : [0.34, 0.36, 0.46],
    shellRim: isLight ? [0.22, 0.24, 0.32] : [0.76, 0.8, 0.92],
  }
}

export function nodeMatchesLayer(node: BrainGraphNode, layer: BrainLayerFilter): boolean {
  if (layer === 'all') return true
  if (layer === 'ideas') return node.kind === 'clip' || node.kind === 'note' || node.kind === 'decision'
  if (layer === 'voice') return node.kind === 'recording' || node.id === 'hub:asr_lexicon'
  if (layer === 'entities') return node.kind === 'entity' || node.kind === 'hub'
  if (layer === 'recommendations') return node.kind === 'recommendation' || node.kind === 'evolution'
  if (layer === 'anticipation') return node.kind === 'anticipation' || node.kind === 'prep_kit' || node.kind === 'radar'
  if (layer === 'rules') return node.kind === 'rule' || node.kind === 'claim'
  return true
}

function getNodeColor(node: BrainGraphNode, isLight: boolean): [number, number, number] {
  const lobeCol = isLight ? LOBE_META[node.lobe].colorLight : LOBE_META[node.lobe].colorDark
  if (node.kind === 'anticipation' || node.kind === 'prep_kit') {
    return isLight ? [0.85, 0.48, 0.06] : [0.99, 0.72, 0.22]
  }
  if (node.kind === 'recommendation') {
    return isLight ? [0.54, 0.22, 0.88] : [0.74, 0.48, 0.99]
  }
  if (node.kind === 'evolution') {
    return isLight ? [0.72, 0.3, 0.76] : [0.92, 0.52, 0.96]
  }
  if (node.kind === 'entity') {
    return isLight ? [0.08, 0.6, 0.38] : [0.24, 0.86, 0.58]
  }
  if (node.kind === 'radar' || node.kind === 'work_signal') {
    return isLight ? [0.84, 0.22, 0.36] : [0.98, 0.45, 0.55]
  }
  return lobeCol
}

function getNodeShapeCode(kind: BrainNodeKind): number {
  // 0 = standard orb, 1 = beacon ring (anticipation/prep_kit/evolution), 2 = hub double-ring (entity/hub), 3 = diamond-halo (recommendation)
  if (kind === 'anticipation' || kind === 'prep_kit' || kind === 'evolution') return 1
  if (kind === 'entity' || kind === 'hub') return 2
  if (kind === 'recommendation') return 3
  return 0
}

// --- Compact 4x4 Column-Major Matrix Helpers (Zero allocations in hot loop) ---
function mat4Perspective(out: Float32Array, fovy: number, aspect: number, near: number, far: number): void {
  const f = 1.0 / Math.tan(fovy / 2)
  const nf = 1 / (near - far)
  out.fill(0)
  out[0] = f / Math.max(0.1, aspect)
  out[5] = f
  out[10] = (far + near) * nf
  out[11] = -1
  out[14] = 2 * far * near * nf
}

function mat4LookAt(
  out: Float32Array,
  ex: number, ey: number, ez: number,
  cx: number, cy: number, cz: number,
  ux: number, uy: number, uz: number
): void {
  let zx = ex - cx, zy = ey - cy, zz = ez - cz
  let len = Math.hypot(zx, zy, zz) || 1
  zx /= len; zy /= len; zz /= len

  let xx = uy * zz - uz * zy
  let xy = uz * zx - ux * zz
  let xz = ux * zy - uy * zx
  len = Math.hypot(xx, xy, xz) || 1
  xx /= len; xy /= len; xz /= len

  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0
  out[12] = -(xx * ex + xy * ey + xz * ez)
  out[13] = -(yx * ex + yy * ey + yz * ez)
  out[14] = -(zx * ex + zy * ey + zz * ez)
  out[15] = 1
}

function mat4Multiply(out: Float32Array, a: Float32Array, b: Float32Array): void {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3]
    out[col * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3
  }
}

// --- WebGL2 Shaders ---
const SHELL_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in float aLobeIdx;
layout(location=3) in float aSulcus;

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uLobeAlpha[6];
uniform vec3 uLobeColor[6];

out vec3 vNormal;
out vec3 vViewDir;
out vec3 vLobeColor;
out float vLobeAlpha;
out float vSulcus;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vNormal = normalize(aNormal);
  vViewDir = normalize(uCamPos - aPos);
  int idx = clamp(int(aLobeIdx + 0.5), 0, 5);
  vLobeAlpha = uLobeAlpha[idx];
  vLobeColor = uLobeColor[idx];
  vSulcus = aSulcus;
}
`

const SHELL_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vViewDir;
in vec3 vLobeColor;
in float vLobeAlpha;
in float vSulcus;

uniform vec3 uShellBase;
uniform vec3 uShellRim;
uniform float uIsLight;
uniform float uShellOpacity;

out vec4 fragColor;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewDir);
  float ndv = abs(dot(N, V));
  float fresnel = pow(1.0 - ndv, 2.25);

  // Key scientific top-front light + gentle cool rim
  vec3 L = normalize(vec3(0.45, 0.78, 0.52));
  float diff = max(dot(N, L), 0.0) * 0.55 + 0.45;

  // Cortical folding contrast (sulcal valleys slightly darker, gyral ridges softly lit)
  float foldShade = mix(0.66, 1.18, vSulcus);
  vec3 tint = mix(uShellBase, vLobeColor, uIsLight > 0.5 ? 0.30 : 0.36);
  vec3 col = mix(tint * diff * foldShade, mix(uShellRim, vLobeColor, 0.45), fresnel * 0.78);

  float baseAlpha = (0.045 + fresnel * 0.24 + (1.0 - vSulcus) * 0.035) * vLobeAlpha * uShellOpacity;
  if (uIsLight > 0.5) {
    baseAlpha *= 1.05;
  }
  fragColor = vec4(col, clamp(baseAlpha, 0.0, 0.44));
}
`

const LATTICE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in float aLobeIdx;
layout(location=2) in float aSulcus;

uniform mat4 uViewProj;
uniform float uDpr;
uniform float uLobeAlpha[6];
uniform vec3 uLobeColor[6];
uniform float uShellOpacity;

out vec3 vColor;
out float vAlpha;

void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  int idx = clamp(int(aLobeIdx + 0.5), 0, 5);
  float depthFade = clamp(1.35 - clip.w * 0.16, 0.25, 1.0);
  gl_PointSize = (1.6 + aSulcus * 1.1) * uDpr * clamp(3.4 / max(clip.w, 0.6), 0.65, 1.45);
  vColor = uLobeColor[idx];
  vAlpha = (0.14 + aSulcus * 0.22) * uLobeAlpha[idx] * depthFade * uShellOpacity;
}
`

const LATTICE_FS = `#version 300 es
precision highp float;
in vec3 vColor;
in float vAlpha;
out vec4 fragColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;
  float soft = smoothstep(0.5, 0.12, r);
  fragColor = vec4(vColor, vAlpha * soft);
}
`

const EDGE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in float aT;
layout(location=2) in vec3 aColor;
layout(location=3) in float aAlpha;
layout(location=4) in float aPulseMeta; // packed: speed in floor, phase in fract; negative = no pulse

uniform mat4 uViewProj;

out float vT;
out vec3 vColor;
out float vAlpha;
out float vPulseMeta;

void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vT = aT;
  vColor = aColor;
  vAlpha = aAlpha;
  vPulseMeta = aPulseMeta;
}
`

const EDGE_FS = `#version 300 es
precision highp float;
in float vT;
in vec3 vColor;
in float vAlpha;
in float vPulseMeta;

uniform float uTime;
uniform float uIsLight;
uniform float uPulseIntensity;

out vec4 fragColor;

void main() {
  if (vAlpha <= 0.004) discard;
  float alpha = vAlpha;
  vec3 col = vColor;

  // Taper tips gently where fibers meet nodes
  float endFade = smoothstep(0.0, 0.08, vT) * smoothstep(1.0, 0.92, vT);

  if (vPulseMeta > 0.0 && uPulseIntensity > 0.01) {
    float speed = 0.22 + floor(vPulseMeta) * 0.08;
    float phase = fract(vPulseMeta);
    float head = fract(uTime * speed + phase);
    float dist = head - vT;
    if (dist < 0.0) dist += 1.0;
    // Comet-like directional action potential wave
    float pulse = exp(-dist * 11.5) * smoothstep(0.28, 0.0, dist);
    float boost = pulse * uPulseIntensity;
    col = mix(col, uIsLight > 0.5 ? col * 0.55 : vec3(1.0, 0.98, 0.94), boost * 0.72);
    alpha = clamp(alpha + boost * 0.68, 0.0, 0.96);
  }

  fragColor = vec4(col, alpha * (0.45 + 0.55 * endFade));
}
`

const NODE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aQuad; // -1..1 quad
// Instanced attributes:
layout(location=1) in vec3 aCenter;
layout(location=2) in vec3 aColor;
layout(location=3) in float aSize;
layout(location=4) in float aAlpha;
layout(location=5) in float aFlags; // shapeCode + pulseFlag*8 + selected*16 + hovered*32 + cascade*64

uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform float uDpr;
uniform float uTime;

out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vShape;
out float vPulse;
out float vSelected;
out float vHovered;
out float vCascade;

void main() {
  vec4 clip = uViewProj * vec4(aCenter, 1.0);
  float perspectiveScale = clamp(3.3 / max(clip.w, 0.6), 0.58, 1.65);

  int f = int(aFlags + 0.5);
  float shape = float(f & 7);
  float hasPulse = float((f >> 3) & 1);
  float isSel = float((f >> 4) & 1);
  float isHov = float((f >> 5) & 1);
  float isCas = float((f >> 6) & 1);

  float breathe = 1.0 + hasPulse * 0.08 * sin(uTime * 2.6 + aCenter.x * 5.0 + aCenter.z * 4.0);
  float extra = 1.0 + isSel * 0.36 + isHov * 0.24 + isCas * 0.22;
  float pxRadius = aSize * perspectiveScale * breathe * extra * uDpr;

  vec2 ndcOffset = (aQuad * pxRadius * 2.15) / max(uViewport, vec2(1.0));
  gl_Position = vec4(clip.xy + ndcOffset * clip.w, clip.z, clip.w);

  vUv = aQuad;
  vColor = aColor;
  vAlpha = aAlpha * clamp(1.38 - clip.w * 0.14, 0.34, 1.0);
  vShape = shape;
  vPulse = hasPulse;
  vSelected = isSel;
  vHovered = isHov;
  vCascade = isCas;
}
`

const NODE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
in float vShape;
in float vPulse;
in float vSelected;
in float vHovered;
in float vCascade;

uniform float uIsLight;
uniform float uTime;

out vec4 fragColor;

void main() {
  if (vAlpha <= 0.01) discard;
  float r = length(vUv);
  if (r > 1.0) discard;

  float aa = 0.065;
  // Soft atmospheric halo around active/important nodes
  float haloStrength = 0.18 + vSelected * 0.32 + vHovered * 0.24 + vCascade * 0.34 + vPulse * 0.10;
  float halo = exp(-r * r * 4.2) * haloStrength;

  // Crisp main orb radius
  float coreR = 0.42;
  float coreMask = smoothstep(coreR + aa, coreR - aa, r);

  // Subtle rim border around orb for razor-sharp separation
  float rim = smoothstep(coreR + aa * 1.4, coreR, r) - smoothstep(coreR - 0.02, coreR - 0.09, r);

  // Special outer ring for Beacons (shape 1), Entity/Core Hubs (shape 2), Recommendations (shape 3), or Selected/Hovered
  float outerRing = 0.0;
  if (vShape > 0.5 || vSelected > 0.5 || vHovered > 0.5 || vCascade > 0.5) {
    float ringR = (vSelected > 0.5 || vCascade > 0.5) ? 0.74 : 0.66;
    float ringW = (vSelected > 0.5 || vHovered > 0.5) ? 0.068 : 0.045;
    float ringDist = abs(r - ringR);
    if (vShape > 2.5 && vSelected < 0.5) {
      // Subtle diamond contour for Recommendations
      float diam = abs(vUv.x) + abs(vUv.y);
      ringDist = abs(diam - 0.82) * 0.72;
    }
    outerRing = smoothstep(ringW + aa * 0.8, ringW * 0.35, ringDist) * (0.58 + vSelected * 0.42 + vHovered * 0.35);
  }

  // Subtle specular core highlight for 3D depth
  float spec = smoothstep(0.28, 0.0, length(vUv - vec2(-0.13, 0.14))) * 0.45 * coreMask;
  vec3 coreCol = mix(vColor, vec3(1.0), spec * (uIsLight > 0.5 ? 0.45 : 0.7));
  vec3 rimCol = uIsLight > 0.5 ? vec3(0.12, 0.13, 0.16) : vec3(0.06, 0.06, 0.08);

  vec3 col = vColor;
  col = mix(col, coreCol, coreMask);
  col = mix(col, rimCol, rim * 0.55);
  if (vSelected > 0.5 || vCascade > 0.5) {
    vec3 highlight = uIsLight > 0.5 ? vColor * 0.7 : vec3(1.0, 0.99, 0.96);
    col = mix(col, highlight, outerRing * 0.75);
  }

  float a = clamp(halo + coreMask * 0.98 + outerRing * 0.85, 0.0, 1.0) * vAlpha;
  fragColor = vec4(col, a);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)
  if (!sh) throw new Error('WebGL2 createShader failed')
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error'
    gl.deleteShader(sh)
    throw new Error(log)
  }
  return sh
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  if (!prog) throw new Error('WebGL2 createProgram failed')
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown link error'
    gl.deleteProgram(prog)
    throw new Error(log)
  }
  return prog
}

const EDGE_SEGMENTS = 14

export class BrainAtlasEngine {
  private glCanvas: HTMLCanvasElement
  private labelCanvas: HTMLCanvasElement
  private labelCtx: CanvasRenderingContext2D | null
  private callbacks: BrainAtlasCallbacks

  private gl: WebGL2RenderingContext | null = null
  private fallback2dCtx: CanvasRenderingContext2D | null = null
  private backend: 'webgl2' | 'canvas2d' = 'webgl2'

  // WebGL2 objects
  private shellProg: WebGLProgram | null = null
  private latticeProg: WebGLProgram | null = null
  private edgeProg: WebGLProgram | null = null
  private nodeProg: WebGLProgram | null = null

  // Cached uniform locations (zero string lookups per frame)
  private uShell: Record<string, WebGLUniformLocation | null> = {}
  private uLattice: Record<string, WebGLUniformLocation | null> = {}
  private uEdge: Record<string, WebGLUniformLocation | null> = {}
  private uNode: Record<string, WebGLUniformLocation | null> = {}

  private shellVao: WebGLVertexArrayObject | null = null
  private shellIndexCount = 0
  private latticeVao: WebGLVertexArrayObject | null = null
  private latticeCount = 0

  private edgeVao: WebGLVertexArrayObject | null = null
  private edgeVbo: WebGLBuffer | null = null
  private edgeVertexCount = 0
  private edgeFloatBuf: Float32Array = new Float32Array(0)

  private nodeVao: WebGLVertexArrayObject | null = null
  private nodeInstanceVbo: WebGLBuffer | null = null
  private nodeInstanceBuf: Float32Array = new Float32Array(0)

  private mesh: AnatomicalMeshData
  private layout: BrainAtlasLayout = { nodes: [], edges: [], nodeById: new Map() }
  private theme: ThemeColors

  private options: BrainAtlasStateOptions = {
    activeLobe: 'all',
    layerFilter: 'all',
    searchQuery: '',
    selectedNodeId: null,
    highlightedNeighborId: null,
    showLabels: true,
    autoRotate: true,
    pathwayMode: 'pulse',
    showShell: true,
  }

  // Camera state (spherical orbit with smooth inertial damping + fly-to target)
  private yaw = 0.94 // iconic 3/4 lateral-anterior anatomical profile
  private pitch = 0.16
  private distance = 4.15
  private targetYaw = 0.94
  private targetPitch = 0.16
  private targetDistance = 4.15
  private velYaw = 0
  private velPitch = 0
  private camFocusX = 0
  private camFocusY = -0.04
  private camFocusZ = 0
  private targetFocusX = 0
  private targetFocusY = -0.04
  private targetFocusZ = 0
  private isFlying = false

  // Reusable matrix scratch buffers (zero GC per frame)
  private projMat = new Float32Array(16)
  private viewMat = new Float32Array(16)
  private viewProjMat = new Float32Array(16)
  private camPos = new Float32Array(3)
  private lobeAlphaArr = new Float32Array(6)
  private lobeColorArr = new Float32Array(18)

  // Screen-space projection cache for zero-cost picking & label culling
  private screenX = new Float32Array(0)
  private screenY = new Float32Array(0)
  private screenDepth = new Float32Array(0)
  private screenVisible = new Uint8Array(0)
  private nodeMatchMask = new Uint8Array(0)
  private nodeDegreeRank: number[] = []

  // Cascade animation state (2-hop wave fired from a node)
  private cascadeOriginIdx = -1
  private cascadeStartTime = -100
  private cascadeHopMap = new Map<number, number>()
  private cascadeEdgeSet = new Set<number>()

  // Pointer & Drag state
  private hoveredIdx = -1
  private pointerDown = false
  private pointerMoved = false
  private draggingNodeIdx = -1
  private dragStartX = 0
  private dragStartY = 0
  private lastPointerX = 0
  private lastPointerY = 0
  private pinchDist = 0
  private activePointers = new Map<number, { x: number; y: number }>()

  // Lifecycle
  private width = 800
  private height = 560
  private dpr = 1
  private rafId = 0
  private disposed = false
  private paused = false
  private reducedMotion = false
  private startPerf = performance.now()
  private lastFramePerf = performance.now()
  private buffersDirty = true
  private lastSortYaw = -999
  private lastSortPitch = -999
  private sortedNodeOrder: number[] = []
  private sortedNodeInstanceBuf: Float32Array = new Float32Array(0)
  private themeObserver: MutationObserver | null = null
  private resizeObserver: ResizeObserver | null = null

  constructor(
    glCanvas: HTMLCanvasElement,
    labelCanvas: HTMLCanvasElement,
    callbacks: BrainAtlasCallbacks = {}
  ) {
    this.glCanvas = glCanvas
    this.labelCanvas = labelCanvas
    this.labelCtx = labelCanvas.getContext('2d')
    this.callbacks = callbacks
    this.mesh = getAnatomicalBrainMesh()
    this.theme = readLiveTheme()
    this.reducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

    this.initRenderer()
    this.bindEvents()
    this.handleResize()

    // Watch theme switches (dark/light/Nord/Serika/Paper/Latte) dynamically
    if (typeof MutationObserver !== 'undefined') {
      this.themeObserver = new MutationObserver(() => {
        this.theme = readLiveTheme()
        this.buffersDirty = true
      })
      this.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme'],
      })
    }

    this.startLoop()
  }

  private initRenderer(): void {
    try {
      const gl = this.glCanvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        depth: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      })
      if (!gl) throw new Error('WebGL2 unavailable')
      this.gl = gl
      this.backend = 'webgl2'

      this.shellProg = linkProgram(gl, SHELL_VS, SHELL_FS)
      this.latticeProg = linkProgram(gl, LATTICE_VS, LATTICE_FS)
      this.edgeProg = linkProgram(gl, EDGE_VS, EDGE_FS)
      this.nodeProg = linkProgram(gl, NODE_VS, NODE_FS)

      this.uShell = {
        uViewProj: gl.getUniformLocation(this.shellProg, 'uViewProj'),
        uCamPos: gl.getUniformLocation(this.shellProg, 'uCamPos'),
        uLobeAlpha: gl.getUniformLocation(this.shellProg, 'uLobeAlpha'),
        uLobeColor: gl.getUniformLocation(this.shellProg, 'uLobeColor'),
        uShellBase: gl.getUniformLocation(this.shellProg, 'uShellBase'),
        uShellRim: gl.getUniformLocation(this.shellProg, 'uShellRim'),
        uIsLight: gl.getUniformLocation(this.shellProg, 'uIsLight'),
        uShellOpacity: gl.getUniformLocation(this.shellProg, 'uShellOpacity'),
      }
      this.uLattice = {
        uViewProj: gl.getUniformLocation(this.latticeProg, 'uViewProj'),
        uDpr: gl.getUniformLocation(this.latticeProg, 'uDpr'),
        uLobeAlpha: gl.getUniformLocation(this.latticeProg, 'uLobeAlpha'),
        uLobeColor: gl.getUniformLocation(this.latticeProg, 'uLobeColor'),
        uShellOpacity: gl.getUniformLocation(this.latticeProg, 'uShellOpacity'),
      }
      this.uEdge = {
        uViewProj: gl.getUniformLocation(this.edgeProg, 'uViewProj'),
        uTime: gl.getUniformLocation(this.edgeProg, 'uTime'),
        uIsLight: gl.getUniformLocation(this.edgeProg, 'uIsLight'),
        uPulseIntensity: gl.getUniformLocation(this.edgeProg, 'uPulseIntensity'),
      }
      this.uNode = {
        uViewProj: gl.getUniformLocation(this.nodeProg, 'uViewProj'),
        uViewport: gl.getUniformLocation(this.nodeProg, 'uViewport'),
        uDpr: gl.getUniformLocation(this.nodeProg, 'uDpr'),
        uTime: gl.getUniformLocation(this.nodeProg, 'uTime'),
        uIsLight: gl.getUniformLocation(this.nodeProg, 'uIsLight'),
      }

      this.uploadStaticAnatomicalBuffers(gl)
      this.initDynamicGraphBuffers(gl)
      this.callbacks.onRendererReady?.('webgl2')
    } catch {
      this.gl = null
      this.backend = 'canvas2d'
      this.fallback2dCtx = this.glCanvas.getContext('2d')
      this.callbacks.onRendererReady?.('canvas2d')
    }
  }

  private uploadStaticAnatomicalBuffers(gl: WebGL2RenderingContext): void {
    // 1. Shell VAO
    const shellVao = gl.createVertexArray()
    gl.bindVertexArray(shellVao)
    const shellVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, shellVbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.mesh.vertices, gl.STATIC_DRAW)
    const stride = 8 * 4
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 24)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 28)

    const shellEbo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shellEbo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.mesh.indices, gl.STATIC_DRAW)
    this.shellVao = shellVao
    this.shellIndexCount = this.mesh.indices.length

    // 2. Lattice VAO
    const latVao = gl.createVertexArray()
    gl.bindVertexArray(latVao)
    const latVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, latVbo)
    gl.bufferData(gl.ARRAY_BUFFER, this.mesh.latticePoints, gl.STATIC_DRAW)
    const lStride = 5 * 4
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, lStride, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, lStride, 12)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, lStride, 16)
    this.latticeVao = latVao
    this.latticeCount = this.mesh.latticeCount

    gl.bindVertexArray(null)
  }

  private initDynamicGraphBuffers(gl: WebGL2RenderingContext): void {
    // Edge VAO: [x, y, z, t, r, g, b, alpha, pulseMeta] = 9 floats
    const edgeVao = gl.createVertexArray()
    gl.bindVertexArray(edgeVao)
    const edgeVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, edgeVbo)
    const eStride = 9 * 4
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, eStride, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, eStride, 12)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, eStride, 16)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, eStride, 28)
    gl.enableVertexAttribArray(4)
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, eStride, 32)
    this.edgeVao = edgeVao
    this.edgeVbo = edgeVbo

    // Instanced Node VAO
    const nodeVao = gl.createVertexArray()
    gl.bindVertexArray(nodeVao)
    const quadVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    // Per-instance: [cx, cy, cz, r, g, b, size, alpha, flags] = 9 floats
    const instVbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo)
    const nStride = 9 * 4
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, nStride, 0)
    gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, nStride, 12)
    gl.vertexAttribDivisor(2, 1)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, nStride, 24)
    gl.vertexAttribDivisor(3, 1)
    gl.enableVertexAttribArray(4)
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, nStride, 28)
    gl.vertexAttribDivisor(4, 1)
    gl.enableVertexAttribArray(5)
    gl.vertexAttribPointer(5, 1, gl.FLOAT, false, nStride, 32)
    gl.vertexAttribDivisor(5, 1)

    this.nodeVao = nodeVao
    this.nodeInstanceVbo = instVbo
    gl.bindVertexArray(null)
  }

  public setGraph(payload: BrainGraphPayload): void {
    // Preserve any user-pinned node coordinates across live refreshes
    const prevPinned = new Map<string, { x: number; y: number; z: number }>()
    for (const ln of this.layout.nodes) {
      if (ln.pinned) prevPinned.set(ln.node.id, { x: ln.x, y: ln.y, z: ln.z })
    }

    const next = buildBrainAtlasLayout(payload)
    for (const ln of next.nodes) {
      const pin = prevPinned.get(ln.node.id)
      if (pin) {
        ln.x = pin.x
        ln.y = pin.y
        ln.z = pin.z
        ln.pinned = true
      }
    }
    if (prevPinned.size > 0) {
      for (const le of next.edges) {
        const c = computeEdgeBezierControls(next.nodes[le.sourceIdx], next.nodes[le.targetIdx])
        le.c1x = c.c1x; le.c1y = c.c1y; le.c1z = c.c1z
        le.c2x = c.c2x; le.c2y = c.c2y; le.c2z = c.c2z
      }
    }

    this.layout = next
    const n = next.nodes.length
    this.screenX = new Float32Array(n)
    this.screenY = new Float32Array(n)
    this.screenDepth = new Float32Array(n)
    this.screenVisible = new Uint8Array(n)
    this.nodeMatchMask = new Uint8Array(n)
    this.nodeInstanceBuf = new Float32Array(n * 9)
    this.sortedNodeInstanceBuf = new Float32Array(n * 9)
    this.sortedNodeOrder = Array.from({ length: n }, (_, idx) => idx)
    this.lastSortYaw = -999
    this.edgeFloatBuf = new Float32Array(next.edges.length * EDGE_SEGMENTS * 2 * 9)

    // Pre-sort node indices by salience (weight + degree) for fast priority label selection
    this.nodeDegreeRank = next.nodes
      .map((ln) => ln.index)
      .sort((a, b) => {
        const na = next.nodes[a]
        const nb = next.nodes[b]
        const sa = na.node.weight * 10 + na.degree + (na.node.pulse ? 3 : 0)
        const sb = nb.node.weight * 10 + nb.degree + (nb.node.pulse ? 3 : 0)
        return sb - sa
      })

    this.hoveredIdx = -1
    this.recomputeFilterMask()
    this.buffersDirty = true
  }

  public updateOptions(patch: Partial<BrainAtlasStateOptions>): void {
    const prevLobe = this.options.activeLobe
    const prevSelected = this.options.selectedNodeId
    const prevSearch = this.options.searchQuery
    this.options = { ...this.options, ...patch }

    this.recomputeFilterMask()
    this.buffersDirty = true

    if (patch.activeLobe !== undefined && patch.activeLobe !== prevLobe) {
      if (patch.activeLobe === 'all') {
        this.resetCamera()
      } else {
        const cam = LOBE_META[patch.activeLobe].camera
        this.flyToCamera(cam.yaw, cam.pitch, 4.15 / cam.zoom, 0, -0.04, 0)
      }
    }

    if (patch.selectedNodeId !== undefined && patch.selectedNodeId !== prevSelected && patch.selectedNodeId) {
      this.focusOnNode(patch.selectedNodeId, false)
    }

    if (patch.searchQuery !== undefined && patch.searchQuery !== prevSearch && patch.searchQuery.trim().length >= 2) {
      // Smoothly aim toward the centroid of search hits
      let sx = 0, sy = 0, sz = 0, cnt = 0
      for (let i = 0; i < this.layout.nodes.length; i++) {
        if (this.nodeMatchMask[i] === 1) {
          const ln = this.layout.nodes[i]
          sx += ln.x; sy += ln.y; sz += ln.z; cnt++
        }
      }
      if (cnt > 0 && cnt <= 24) {
        sx /= cnt; sy /= cnt; sz /= cnt
        const yaw = Math.atan2(sx, sz)
        const pitch = Math.max(-0.55, Math.min(0.65, sy * 0.55 + 0.12))
        this.flyToCamera(yaw, pitch, Math.min(this.distance, 3.6), sx * 0.18, sy * 0.18, sz * 0.18)
      }
    }
  }

  public focusOnNode(nodeId: string, triggerCascade = false): void {
    const ln = this.layout.nodeById.get(nodeId)
    if (!ln) return
    // Compute optimal viewing angle that faces this node clearly from outside the cortex
    const yaw = Math.atan2(ln.x, ln.z)
    const rHoriz = Math.hypot(ln.x, ln.z) || 0.25
    const pitch = Math.max(-0.62, Math.min(0.75, Math.atan2(ln.y + 0.1, rHoriz) * 0.72 + 0.08))
    this.flyToCamera(yaw, pitch, Math.min(this.distance, 3.45), ln.x * 0.28, ln.y * 0.28, ln.z * 0.28)
    if (triggerCascade) {
      this.triggerCascadeFromNode(nodeId)
    }
  }

  public triggerCascadeFromNode(nodeId: string): void {
    const origin = this.layout.nodeById.get(nodeId)
    if (!origin) return
    this.cascadeOriginIdx = origin.index
    this.cascadeStartTime = (performance.now() - this.startPerf) * 0.001
    this.cascadeHopMap.clear()
    this.cascadeEdgeSet.clear()
    this.cascadeHopMap.set(origin.index, 0)

    // 2-hop BFS to reveal causal ripple across ideas -> recommendations -> anticipation
    const queue: Array<{ idx: number; hop: number }> = [{ idx: origin.index, hop: 0 }]
    while (queue.length > 0) {
      const cur = queue.shift()!
      if (cur.hop >= 2) continue
      const ln = this.layout.nodes[cur.idx]
      for (const eIdx of ln.edgeIndices) {
        const le = this.layout.edges[eIdx]
        const other = le.sourceIdx === cur.idx ? le.targetIdx : le.sourceIdx
        this.cascadeEdgeSet.add(eIdx)
        if (!this.cascadeHopMap.has(other)) {
          this.cascadeHopMap.set(other, cur.hop + 1)
          queue.push({ idx: other, hop: cur.hop + 1 })
        }
      }
    }
    this.buffersDirty = true
  }

  public resetCamera(): void {
    this.flyToCamera(0.94, 0.16, 4.15, 0, -0.04, 0)
  }

  public unpinAll(): void {
    let changed = false
    for (const ln of this.layout.nodes) {
      if (ln.pinned) {
        ln.x = ln.homeX
        ln.y = ln.homeY
        ln.z = ln.homeZ
        ln.pinned = false
        changed = true
      }
    }
    if (changed) {
      for (const le of this.layout.edges) {
        const c = computeEdgeBezierControls(this.layout.nodes[le.sourceIdx], this.layout.nodes[le.targetIdx])
        le.c1x = c.c1x; le.c1y = c.c1y; le.c1z = c.c1z
        le.c2x = c.c2x; le.c2y = c.c2y; le.c2z = c.c2z
      }
      this.buffersDirty = true
    }
  }

  private flyToCamera(yaw: number, pitch: number, dist: number, fx: number, fy: number, fz: number): void {
    // Take shortest angular path for yaw
    const diff = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))
    this.targetYaw = this.yaw + diff
    this.targetPitch = Math.max(-1.15, Math.min(1.15, pitch))
    this.targetDistance = Math.max(2.2, Math.min(6.4, dist))
    this.targetFocusX = fx
    this.targetFocusY = fy
    this.targetFocusZ = fz
    this.velYaw = 0
    this.velPitch = 0
    this.isFlying = true
  }

  private recomputeFilterMask(): void {
    const q = this.options.searchQuery.trim().toLowerCase()
    const { activeLobe, layerFilter } = this.options
    for (let i = 0; i < this.layout.nodes.length; i++) {
      const n = this.layout.nodes[i].node
      const lobeOk = activeLobe === 'all' || n.lobe === activeLobe
      const layerOk = nodeMatchesLayer(n, layerFilter)
      let searchOk = true
      if (q) {
        const hay = `${n.title} ${n.subtitle || ''} ${n.summary} ${(n.tags || []).join(' ')} ${(n.people || []).join(' ')} ${n.domain || ''}`.toLowerCase()
        searchOk = hay.includes(q)
      }
      this.nodeMatchMask[i] = lobeOk && layerOk && searchOk ? 1 : 0
    }
  }

  private rebuildDynamicBuffers(nowSec: number): void {
    const nodes = this.layout.nodes
    const edges = this.layout.edges
    const isLight = this.theme.isLight

    const selectedLn = this.options.selectedNodeId ? this.layout.nodeById.get(this.options.selectedNodeId) : undefined
    const selectedIdx = selectedLn ? selectedLn.index : -1
    const activeFocusIdx = this.hoveredIdx >= 0 ? this.hoveredIdx : selectedIdx
    const highlightedNeighborLn = this.options.highlightedNeighborId
      ? this.layout.nodeById.get(this.options.highlightedNeighborId)
      : undefined
    const highlightedNeighborIdx = highlightedNeighborLn ? highlightedNeighborLn.index : -1

    const cascadeElapsed = nowSec - this.cascadeStartTime
    const cascadeActive = this.cascadeOriginIdx >= 0 && cascadeElapsed >= 0 && cascadeElapsed < 5.5

    const neighborSet = new Set<number>()
    if (activeFocusIdx >= 0) {
      neighborSet.add(activeFocusIdx)
      for (const nb of nodes[activeFocusIdx].neighbors) neighborSet.add(nb)
    }

    // 1. Rebuild Node Instance Buffer
    const nBuf = this.nodeInstanceBuf
    for (let i = 0; i < nodes.length; i++) {
      const ln = nodes[i]
      const n = ln.node
      const matched = this.nodeMatchMask[i] === 1
      const isSel = i === selectedIdx
      const isHov = i === this.hoveredIdx
      const isNeighbor = neighborSet.has(i)
      const isHighlightPair = i === highlightedNeighborIdx
      const hop = cascadeActive ? this.cascadeHopMap.get(i) : undefined
      const isCasLit = hop !== undefined && cascadeElapsed >= hop * 0.32 && cascadeElapsed < hop * 0.32 + 2.6

      const col = getNodeColor(n, isLight)
      let alpha = matched ? 0.94 : 0.1
      if (activeFocusIdx >= 0 && !isSel && !isHov) {
        alpha = isHighlightPair ? 1.0 : isNeighbor ? (matched ? 0.96 : 0.62) : matched ? 0.24 : 0.06
      }
      if (isCasLit) alpha = 1.0
      if (isSel || isHov) alpha = 1.0

      const baseSize = 5.0 + n.weight * 6.2 + (ln.pinned ? 1.5 : 0)
      const shape = getNodeShapeCode(n.kind)
      const flags =
        shape |
        ((n.pulse && matched ? 1 : 0) << 3) |
        ((isSel || isHighlightPair ? 1 : 0) << 4) |
        ((isHov ? 1 : 0) << 5) |
        ((isCasLit ? 1 : 0) << 6)

      const off = i * 9
      nBuf[off] = ln.x
      nBuf[off + 1] = ln.y
      nBuf[off + 2] = ln.z
      nBuf[off + 3] = col[0]
      nBuf[off + 4] = col[1]
      nBuf[off + 5] = col[2]
      nBuf[off + 6] = baseSize
      nBuf[off + 7] = alpha
      nBuf[off + 8] = flags
    }

    // 2. Rebuild Curved Bezier Fiber Tract Buffer
    const eBuf = this.edgeFloatBuf
    const relPalette = isLight ? RELATION_COLORS_LIGHT : RELATION_COLORS_DARK
    let ptr = 0
    const pathMode = this.options.pathwayMode

    for (let i = 0; i < edges.length; i++) {
      const le = edges[i]
      const a = nodes[le.sourceIdx]
      const b = nodes[le.targetIdx]
      const bothMatched = this.nodeMatchMask[le.sourceIdx] === 1 && this.nodeMatchMask[le.targetIdx] === 1
      const oneMatched = this.nodeMatchMask[le.sourceIdx] === 1 || this.nodeMatchMask[le.targetIdx] === 1

      const touchesFocus =
        activeFocusIdx >= 0 && (le.sourceIdx === activeFocusIdx || le.targetIdx === activeFocusIdx)
      const isDirectHighlighted =
        selectedIdx >= 0 &&
        highlightedNeighborIdx >= 0 &&
        ((le.sourceIdx === selectedIdx && le.targetIdx === highlightedNeighborIdx) ||
          (le.targetIdx === selectedIdx && le.sourceIdx === highlightedNeighborIdx))
      const isCasEdge = cascadeActive && this.cascadeEdgeSet.has(i)

      let alpha = 0.0
      if (isDirectHighlighted) {
        alpha = 0.94
      } else if (isCasEdge) {
        alpha = 0.78
      } else if (touchesFocus) {
        alpha = 0.72
      } else if (activeFocusIdx >= 0) {
        alpha = bothMatched ? 0.045 : 0.015
      } else if (pathMode === 'focused') {
        alpha =
          bothMatched && (le.edge.relation === 'anticipates' || le.edge.relation === 'recommends')
            ? 0.28
            : bothMatched
              ? 0.06
              : 0.015
      } else {
        const base = bothMatched ? 0.14 + le.edge.strength * 0.18 : oneMatched ? 0.04 : 0.012
        alpha = isLight ? base * 1.15 : base
      }

      const col = relPalette[le.edge.relation as BrainEdgeRelation] || relPalette.associates
      const shouldPulse =
        isDirectHighlighted ||
        isCasEdge ||
        touchesFocus ||
        (pathMode === 'pulse' &&
          bothMatched &&
          (le.edge.relation === 'anticipates' || le.edge.relation === 'recommends' || le.edge.strength >= 0.74))

      const speedBucket = le.edge.relation === 'anticipates' ? 3 : le.edge.relation === 'recommends' ? 2 : 1
      const phase = ((i * 0.6180339887) % 1) * 0.99
      const pulseMeta = shouldPulse ? speedBucket + Math.max(0.01, phase) : -1.0

      // Evaluate cubic Bezier polyline
      let prevX = a.x, prevY = a.y, prevZ = a.z, prevT = 0
      for (let s = 1; s <= EDGE_SEGMENTS; s++) {
        const t = s / EDGE_SEGMENTS
        const mt = 1 - t
        const b0 = mt * mt * mt
        const b1 = 3 * mt * mt * t
        const b2 = 3 * mt * t * t
        const b3 = t * t * t
        const x = b0 * a.x + b1 * le.c1x + b2 * le.c2x + b3 * b.x
        const y = b0 * a.y + b1 * le.c1y + b2 * le.c2y + b3 * b.y
        const z = b0 * a.z + b1 * le.c1z + b2 * le.c2z + b3 * b.z

        // Vertex 0
        eBuf[ptr++] = prevX; eBuf[ptr++] = prevY; eBuf[ptr++] = prevZ
        eBuf[ptr++] = prevT
        eBuf[ptr++] = col[0]; eBuf[ptr++] = col[1]; eBuf[ptr++] = col[2]
        eBuf[ptr++] = alpha; eBuf[ptr++] = pulseMeta
        // Vertex 1
        eBuf[ptr++] = x; eBuf[ptr++] = y; eBuf[ptr++] = z
        eBuf[ptr++] = t
        eBuf[ptr++] = col[0]; eBuf[ptr++] = col[1]; eBuf[ptr++] = col[2]
        eBuf[ptr++] = alpha; eBuf[ptr++] = pulseMeta

        prevX = x; prevY = y; prevZ = z; prevT = t
      }
    }
    this.edgeVertexCount = ptr / 9

    if (this.gl && this.nodeInstanceVbo && this.edgeVbo) {
      const gl = this.gl
      gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeVbo)
      gl.bufferData(gl.ARRAY_BUFFER, this.edgeFloatBuf, gl.DYNAMIC_DRAW)
      this.lastSortYaw = -999 // trigger clean back-to-front upload
    }

    this.buffersDirty = false
  }

  private uploadDepthSortedNodes(): void {
    if (!this.gl || !this.nodeInstanceVbo) return
    const n = this.layout.nodes.length
    if (n === 0) return
    this.sortedNodeOrder.sort((a, b) => this.screenDepth[b] - this.screenDepth[a])
    const src = this.nodeInstanceBuf
    const dst = this.sortedNodeInstanceBuf
    for (let i = 0; i < n; i++) {
      const sOff = this.sortedNodeOrder[i] * 9
      const dOff = i * 9
      dst[dOff] = src[sOff]
      dst[dOff + 1] = src[sOff + 1]
      dst[dOff + 2] = src[sOff + 2]
      dst[dOff + 3] = src[sOff + 3]
      dst[dOff + 4] = src[sOff + 4]
      dst[dOff + 5] = src[sOff + 5]
      dst[dOff + 6] = src[sOff + 6]
      dst[dOff + 7] = src[sOff + 7]
      dst[dOff + 8] = src[sOff + 8]
    }
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.nodeInstanceVbo)
    this.gl.bufferData(this.gl.ARRAY_BUFFER, dst, this.gl.DYNAMIC_DRAW)
    this.lastSortYaw = this.yaw
    this.lastSortPitch = this.pitch
  }

  private updateCamera(dt: number): void {
    if (this.isFlying) {
      const k = 1 - Math.exp(-dt * 7.5)
      this.yaw += (this.targetYaw - this.yaw) * k
      this.pitch += (this.targetPitch - this.pitch) * k
      this.distance += (this.targetDistance - this.distance) * k
      this.camFocusX += (this.targetFocusX - this.camFocusX) * k
      this.camFocusY += (this.targetFocusY - this.camFocusY) * k
      this.camFocusZ += (this.targetFocusZ - this.camFocusZ) * k
      if (
        Math.abs(this.targetYaw - this.yaw) < 0.0015 &&
        Math.abs(this.targetPitch - this.pitch) < 0.0015 &&
        Math.abs(this.targetDistance - this.distance) < 0.004
      ) {
        this.isFlying = false
      }
    } else {
      if (!this.pointerDown) {
        this.yaw += this.velYaw
        this.pitch = Math.max(-1.22, Math.min(1.22, this.pitch + this.velPitch))
        const damp = Math.pow(0.89, dt * 60)
        this.velYaw *= damp
        this.velPitch *= damp
        if (Math.abs(this.velYaw) < 0.00005) this.velYaw = 0
        if (Math.abs(this.velPitch) < 0.00005) this.velPitch = 0

        if (this.options.autoRotate && !this.reducedMotion && this.hoveredIdx < 0) {
          this.yaw += dt * 0.11
        }
      }
      const zk = 1 - Math.exp(-dt * 11)
      this.distance += (this.targetDistance - this.distance) * zk
      this.camFocusX += (this.targetFocusX - this.camFocusX) * zk
      this.camFocusY += (this.targetFocusY - this.camFocusY) * zk
      this.camFocusZ += (this.targetFocusZ - this.camFocusZ) * zk
    }

    const cosP = Math.cos(this.pitch)
    const sinP = Math.sin(this.pitch)
    const sinY = Math.sin(this.yaw)
    const cosY = Math.cos(this.yaw)
    const ex = this.camFocusX + this.distance * cosP * sinY
    const ey = this.camFocusY + this.distance * sinP
    const ez = this.camFocusZ + this.distance * cosP * cosY

    this.camPos[0] = ex
    this.camPos[1] = ey
    this.camPos[2] = ez

    const aspect = Math.max(0.25, this.width / Math.max(1, this.height))
    mat4Perspective(this.projMat, (38 * Math.PI) / 180, aspect, 0.2, 24.0)
    mat4LookAt(
      this.viewMat,
      ex, ey, ez,
      this.camFocusX, this.camFocusY, this.camFocusZ,
      0, 1, 0
    )
    mat4Multiply(this.viewProjMat, this.projMat, this.viewMat)
  }

  private projectNodesToScreen(): void {
    const m = this.viewProjMat
    const nodes = this.layout.nodes
    const halfW = this.width * 0.5
    const halfH = this.height * 0.5

    for (let i = 0; i < nodes.length; i++) {
      const ln = nodes[i]
      const cx = m[0] * ln.x + m[4] * ln.y + m[8] * ln.z + m[12]
      const cy = m[1] * ln.x + m[5] * ln.y + m[9] * ln.z + m[13]
      const cw = m[3] * ln.x + m[7] * ln.y + m[11] * ln.z + m[15]
      if (cw > 0.1) {
        const invW = 1 / cw
        this.screenX[i] = (cx * invW + 1) * halfW
        this.screenY[i] = (1 - cy * invW) * halfH
        this.screenDepth[i] = cw
        this.screenVisible[i] = 1
      } else {
        this.screenVisible[i] = 0
      }
    }
  }

  private renderWebGL2(nowSec: number): void {
    const gl = this.gl
    if (!gl || !this.shellProg || !this.latticeProg || !this.edgeProg || !this.nodeProg) return

    gl.viewport(0, 0, this.glCanvas.width, this.glCanvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    // Lobe alphas & colors for anatomical shell
    for (let i = 0; i < 6; i++) {
      const lid = LOBE_ORDER[i]
      this.lobeAlphaArr[i] =
        this.options.activeLobe === 'all' ? 1.0 : this.options.activeLobe === lid ? 1.35 : 0.16
      const col = this.theme.isLight ? LOBE_META[lid].colorLight : LOBE_META[lid].colorDark
      this.lobeColorArr[i * 3] = col[0]
      this.lobeColorArr[i * 3 + 1] = col[1]
      this.lobeColorArr[i * 3 + 2] = col[2]
    }

    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    // 1. Translucent Anatomical Cortical Shell (backface culled, depth-write off so interior fibers shine cleanly)
    if (this.options.showShell && this.shellVao) {
      gl.enable(gl.CULL_FACE)
      gl.cullFace(gl.BACK)
      gl.disable(gl.DEPTH_TEST)

      gl.useProgram(this.shellProg)
      gl.uniformMatrix4fv(this.uShell.uViewProj, false, this.viewProjMat)
      gl.uniform3fv(this.uShell.uCamPos, this.camPos)
      gl.uniform1fv(this.uShell.uLobeAlpha, this.lobeAlphaArr)
      gl.uniform3fv(this.uShell.uLobeColor, this.lobeColorArr)
      gl.uniform3fv(this.uShell.uShellBase, this.theme.shellBase)
      gl.uniform3fv(this.uShell.uShellRim, this.theme.shellRim)
      gl.uniform1f(this.uShell.uIsLight, this.theme.isLight ? 1.0 : 0.0)
      gl.uniform1f(this.uShell.uShellOpacity, 1.0)

      gl.bindVertexArray(this.shellVao)
      gl.drawElements(gl.TRIANGLES, this.shellIndexCount, gl.UNSIGNED_INT, 0)
      gl.disable(gl.CULL_FACE)

      // 2. Fine Cortical Surface Lattice Dots
      if (this.latticeVao && this.latticeCount > 0) {
        gl.useProgram(this.latticeProg)
        gl.uniformMatrix4fv(this.uLattice.uViewProj, false, this.viewProjMat)
        gl.uniform1f(this.uLattice.uDpr, this.dpr)
        gl.uniform1fv(this.uLattice.uLobeAlpha, this.lobeAlphaArr)
        gl.uniform3fv(this.uLattice.uLobeColor, this.lobeColorArr)
        gl.uniform1f(this.uLattice.uShellOpacity, 0.82)

        gl.bindVertexArray(this.latticeVao)
        gl.drawArrays(gl.POINTS, 0, this.latticeCount)
      }
    }

    // 3. Curved White-Matter Fiber Tracts + Directional Synaptic Impulses
    if (this.edgeVao && this.edgeVertexCount > 0) {
      gl.disable(gl.DEPTH_TEST)
      gl.useProgram(this.edgeProg)
      gl.uniformMatrix4fv(this.uEdge.uViewProj, false, this.viewProjMat)
      gl.uniform1f(this.uEdge.uTime, this.reducedMotion ? 0 : nowSec)
      gl.uniform1f(this.uEdge.uIsLight, this.theme.isLight ? 1.0 : 0.0)
      gl.uniform1f(
        this.uEdge.uPulseIntensity,
        this.reducedMotion ? 0.0 : this.options.pathwayMode === 'pulse' || this.hoveredIdx >= 0 || this.options.selectedNodeId ? 1.0 : 0.35
      )
      gl.bindVertexArray(this.edgeVao)
      gl.drawArrays(gl.LINES, 0, this.edgeVertexCount)
    }

    // 4. Back-to-Front Sorted Instanced SDF 3D Neural Nodes
    if (this.nodeVao && this.layout.nodes.length > 0) {
      if (
        Math.abs(this.yaw - this.lastSortYaw) > 0.045 ||
        Math.abs(this.pitch - this.lastSortPitch) > 0.045
      ) {
        this.uploadDepthSortedNodes()
      }
      gl.disable(gl.DEPTH_TEST)
      gl.useProgram(this.nodeProg)
      gl.uniformMatrix4fv(this.uNode.uViewProj, false, this.viewProjMat)
      gl.uniform2f(this.uNode.uViewport, this.glCanvas.width, this.glCanvas.height)
      gl.uniform1f(this.uNode.uDpr, this.dpr)
      gl.uniform1f(this.uNode.uTime, this.reducedMotion ? 0 : nowSec)
      gl.uniform1f(this.uNode.uIsLight, this.theme.isLight ? 1.0 : 0.0)

      gl.bindVertexArray(this.nodeVao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.layout.nodes.length)
    }

    gl.bindVertexArray(null)
  }

  private renderCanvas2DFallback(nowSec: number): void {
    const ctx = this.fallback2dCtx
    if (!ctx) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)

    // 1. Cortical surface dots (gives clean 3D silhouette even without WebGL2)
    if (this.options.showShell) {
      const m = this.viewProjMat
      const lp = this.mesh.latticePoints
      const hw = this.width * 0.5
      const hh = this.height * 0.5
      for (let i = 0; i < this.mesh.latticeCount; i += 2) {
        const x = lp[i * 5], y = lp[i * 5 + 1], z = lp[i * 5 + 2]
        const lIdx = Math.round(lp[i * 5 + 3])
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15]
        if (cw <= 0.1) continue
        const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw + 1) * hw
        const sy = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw) * hh
        const col = this.theme.isLight
          ? LOBE_META[LOBE_ORDER[lIdx]].colorLight
          : LOBE_META[LOBE_ORDER[lIdx]].colorDark
        const lobeAlpha =
          this.options.activeLobe === 'all' || this.options.activeLobe === LOBE_ORDER[lIdx] ? 0.28 : 0.06
        ctx.fillStyle = `rgba(${Math.round(col[0] * 255)},${Math.round(col[1] * 255)},${Math.round(col[2] * 255)},${lobeAlpha})`
        ctx.fillRect(sx, sy, 1.8, 1.8)
      }
    }

    // 2. Curved edges
    const edges = this.layout.edges
    const relPalette = this.theme.isLight ? RELATION_COLORS_LIGHT : RELATION_COLORS_DARK
    ctx.lineWidth = 1
    for (let i = 0; i < edges.length; i++) {
      const le = edges[i]
      if (!this.screenVisible[le.sourceIdx] || !this.screenVisible[le.targetIdx]) continue
      const col = relPalette[le.edge.relation] || relPalette.associates
      const alpha = this.nodeMatchMask[le.sourceIdx] && this.nodeMatchMask[le.targetIdx] ? 0.24 : 0.04
      ctx.strokeStyle = `rgba(${Math.round(col[0] * 255)},${Math.round(col[1] * 255)},${Math.round(col[2] * 255)},${alpha})`
      ctx.beginPath()
      ctx.moveTo(this.screenX[le.sourceIdx], this.screenY[le.sourceIdx])
      ctx.lineTo(this.screenX[le.targetIdx], this.screenY[le.targetIdx])
      ctx.stroke()
    }

    // 3. Depth-sorted nodes
    const order = this.layout.nodes.map((ln) => ln.index).sort((a, b) => this.screenDepth[b] - this.screenDepth[a])
    for (const idx of order) {
      if (!this.screenVisible[idx]) continue
      const ln = this.layout.nodes[idx]
      const col = getNodeColor(ln.node, this.theme.isLight)
      const matched = this.nodeMatchMask[idx] === 1
      const r = (4 + ln.node.weight * 4.5) * Math.max(0.65, Math.min(1.35, 3.4 / Math.max(0.8, this.screenDepth[idx])))
      const pulse = ln.node.pulse && !this.reducedMotion ? 1 + 0.08 * Math.sin(nowSec * 3 + idx) : 1
      ctx.beginPath()
      ctx.arc(this.screenX[idx], this.screenY[idx], r * pulse, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(${Math.round(col[0] * 255)},${Math.round(col[1] * 255)},${Math.round(col[2] * 255)},${matched ? 0.92 : 0.14})`
      ctx.fill()
    }
  }

  private renderLabelsOverlay(): void {
    const ctx = this.labelCtx
    if (!ctx) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)

    const nodes = this.layout.nodes
    if (nodes.length === 0) return

    const selectedLn = this.options.selectedNodeId ? this.layout.nodeById.get(this.options.selectedNodeId) : undefined
    const selectedIdx = selectedLn ? selectedLn.index : -1
    const focusIdx = this.hoveredIdx >= 0 ? this.hoveredIdx : selectedIdx

    // Collision boxes (x1, y1, x2, y2) so labels NEVER pile up
    const boxes: Array<[number, number, number, number]> = []
    const overlaps = (x1: number, y1: number, x2: number, y2: number): boolean => {
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i]
        if (x1 < b[2] && x2 > b[0] && y1 < b[3] && y2 > b[1]) return true
      }
      return false
    }

    const drawPillLabel = (idx: number, prominent: boolean) => {
      if (!this.screenVisible[idx]) return
      const sx = this.screenX[idx]
      const sy = this.screenY[idx]
      if (sx < 14 || sx > this.width - 14 || sy < 14 || sy > this.height - 14) return

      const n = nodes[idx].node
      const rawTitle = n.title.length > (prominent ? 38 : 26) ? `${n.title.slice(0, prominent ? 35 : 23).trimEnd()}…` : n.title
      ctx.font = prominent
        ? '600 11.5px "Geist", -apple-system, BlinkMacSystemFont, sans-serif'
        : '500 10.5px "Geist", -apple-system, BlinkMacSystemFont, sans-serif'

      const tw = ctx.measureText(rawTitle).width
      const padX = prominent ? 8 : 6
      const boxW = tw + padX * 2
      const boxH = prominent ? 22 : 18
      const bx = Math.max(10, Math.min(this.width - boxW - 10, sx - boxW * 0.5))
      const by = Math.max(10, sy - boxH - (prominent ? 13 : 9))

      if (!prominent && overlaps(bx - 4, by - 3, bx + boxW + 4, by + boxH + 3)) return
      boxes.push([bx - 4, by - 3, bx + boxW + 4, by + boxH + 3])

      const col = getNodeColor(n, this.theme.isLight)
      const depthAlpha = prominent ? 1 : Math.max(0.55, Math.min(0.95, 1.38 - this.screenDepth[idx] * 0.16))

      ctx.save()
      ctx.globalAlpha = depthAlpha

      // Rounded pill background
      const r = 6
      ctx.beginPath()
      ctx.roundRect(bx, by, boxW, boxH, r)
      ctx.fillStyle = this.theme.pillBg
      ctx.fill()
      ctx.lineWidth = prominent ? 1.25 : 0.85
      ctx.strokeStyle = prominent
        ? `rgba(${Math.round(col[0] * 255)},${Math.round(col[1] * 255)},${Math.round(col[2] * 255)},0.75)`
        : this.theme.pillBorder
      ctx.stroke()

      // Small color dot on prominent label
      ctx.fillStyle = this.theme.text
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'center'
      ctx.fillText(rawTitle, bx + boxW * 0.5, by + boxH * 0.5 + 0.5)
      ctx.restore()
    }

    // 1. Always render hovered & selected pills first
    if (this.hoveredIdx >= 0) drawPillLabel(this.hoveredIdx, true)
    if (selectedIdx >= 0 && selectedIdx !== this.hoveredIdx) drawPillLabel(selectedIdx, true)

    // 2. Render direct 1-hop neighbors of hovered/selected node
    if (focusIdx >= 0) {
      const nbs = nodes[focusIdx].neighbors
      for (let i = 0; i < Math.min(10, nbs.length); i++) {
        const nbIdx = nbs[i]
        if (nbIdx !== this.hoveredIdx && nbIdx !== selectedIdx) {
          drawPillLabel(nbIdx, false)
        }
      }
      return
    }

    // 3. General atlas mode: show collision-free top-salience front-facing labels if enabled
    if (!this.options.showLabels) return
    const maxLabels = this.width < 640 ? 7 : this.width < 1024 ? 12 : 16
    let drawn = boxes.length
    for (let i = 0; i < this.nodeDegreeRank.length && drawn < maxLabels; i++) {
      const idx = this.nodeDegreeRank[i]
      if (this.nodeMatchMask[idx] !== 1) continue
      // Prefer front hemisphere facing camera so labels never clutter back-side nodes
      if (this.screenDepth[idx] > this.distance + 0.35) continue
      const before = boxes.length
      drawPillLabel(idx, false)
      if (boxes.length > before) drawn++
    }
  }

  private pickNodeAt(cssX: number, cssY: number): number {
    let bestIdx = -1
    let bestScore = Infinity
    const hitRadius = 17

    for (let i = 0; i < this.layout.nodes.length; i++) {
      if (!this.screenVisible[i]) continue
      const dx = this.screenX[i] - cssX
      const dy = this.screenY[i] - cssY
      const d = Math.hypot(dx, dy)
      const rad = hitRadius + this.layout.nodes[i].node.weight * 4
      if (d <= rad) {
        // Prefer matched nodes and closer-to-camera nodes
        const penalty = (this.nodeMatchMask[i] === 1 ? 0 : 12) + this.screenDepth[i] * 2.5
        const score = d + penalty
        if (score < bestScore) {
          bestScore = score
          bestIdx = i
        }
      }
    }
    return bestIdx
  }

  private moveDraggedNode(dxCss: number, dyCss: number): void {
    const idx = this.draggingNodeIdx
    if (idx < 0 || idx >= this.layout.nodes.length) return
    const ln = this.layout.nodes[idx]

    // Camera right & up vectors directly from viewMat rows 0 and 1
    const rx = this.viewMat[0], ry = this.viewMat[4], rz = this.viewMat[8]
    const ux = this.viewMat[1], uy = this.viewMat[5], uz = this.viewMat[9]

    const fovRad = (38 * Math.PI) / 180
    const worldPerPx = (2 * Math.tan(fovRad * 0.5) * Math.max(1.2, this.screenDepth[idx])) / Math.max(1, this.height)
    ln.x += (rx * dxCss - ux * dyCss) * worldPerPx
    ln.y += (ry * dxCss - uy * dyCss) * worldPerPx
    ln.z += (rz * dxCss - uz * dyCss) * worldPerPx
    ln.pinned = true

    // Recompute Bezier curves only for incident edges (O(degree), instantaneous!)
    for (const eIdx of ln.edgeIndices) {
      const le = this.layout.edges[eIdx]
      const c = computeEdgeBezierControls(this.layout.nodes[le.sourceIdx], this.layout.nodes[le.targetIdx])
      le.c1x = c.c1x; le.c1y = c.c1y; le.c1z = c.c1z
      le.c2x = c.c2x; le.c2y = c.c2y; le.c2z = c.c2z
    }
    this.buffersDirty = true
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button === 2) return
    const rect = this.labelCanvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    this.labelCanvas.setPointerCapture(e.pointerId)
    this.activePointers.set(e.pointerId, { x, y })

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values())
      this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      this.draggingNodeIdx = -1
      return
    }

    this.pointerDown = true
    this.pointerMoved = false
    this.isFlying = false
    this.dragStartX = x
    this.dragStartY = y
    this.lastPointerX = x
    this.lastPointerY = y
    this.velYaw = 0
    this.velPitch = 0

    const hit = this.pickNodeAt(x, y)
    this.draggingNodeIdx = hit
  }

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.labelCanvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top

    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x, y })
    }

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values())
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      if (this.pinchDist > 0) {
        const scale = this.pinchDist / Math.max(10, dist)
        this.targetDistance = Math.max(2.2, Math.min(6.4, this.targetDistance * scale))
      }
      this.pinchDist = dist
      return
    }

    if (this.pointerDown) {
      const dx = x - this.lastPointerX
      const dy = y - this.lastPointerY
      if (Math.hypot(x - this.dragStartX, y - this.dragStartY) > 4) {
        this.pointerMoved = true
      }
      this.lastPointerX = x
      this.lastPointerY = y

      if (this.draggingNodeIdx >= 0 && this.pointerMoved) {
        this.moveDraggedNode(dx, dy)
        this.labelCanvas.style.cursor = 'grabbing'
      } else if (this.pointerMoved) {
        const sens = 0.0065
        this.velYaw = -dx * sens
        this.velPitch = dy * sens
        this.yaw += this.velYaw
        this.pitch = Math.max(-1.22, Math.min(1.22, this.pitch + this.velPitch))
        this.labelCanvas.style.cursor = 'grabbing'
      }
      return
    }

    // Idle hover hit-test
    const hit = this.pickNodeAt(x, y)
    if (hit !== this.hoveredIdx) {
      this.hoveredIdx = hit
      this.buffersDirty = true
      this.labelCanvas.style.cursor = hit >= 0 ? 'pointer' : 'grab'
      this.callbacks.onHoverNode?.(hit >= 0 ? this.layout.nodes[hit].node.id : null)
    }
  }

  private handlePointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId)
    if (this.labelCanvas.hasPointerCapture(e.pointerId)) {
      this.labelCanvas.releasePointerCapture(e.pointerId)
    }
    if (this.activePointers.size < 2) this.pinchDist = 0

    if (!this.pointerDown) return
    const wasClick = !this.pointerMoved
    const hitNode = this.draggingNodeIdx
    this.pointerDown = false
    this.draggingNodeIdx = -1
    this.labelCanvas.style.cursor = this.hoveredIdx >= 0 ? 'pointer' : 'grab'

    if (wasClick) {
      if (hitNode >= 0) {
        const nodeId = this.layout.nodes[hitNode].node.id
        this.callbacks.onSelectNode?.(nodeId)
      } else {
        this.callbacks.onSelectNode?.(null)
      }
    }
  }

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault()
    this.isFlying = false
    const delta = Math.max(-120, Math.min(120, e.deltaY))
    this.targetDistance = Math.max(2.2, Math.min(6.4, this.targetDistance * (1 + delta * 0.0014)))
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault()
    this.resetCamera()
  }

  private handleDoubleClick = (e: MouseEvent): void => {
    const rect = this.labelCanvas.getBoundingClientRect()
    const hit = this.pickNodeAt(e.clientX - rect.left, e.clientY - rect.top)
    if (hit >= 0) {
      const ln = this.layout.nodes[hit]
      if (ln.pinned) {
        // Double-click a pinned node to smoothly release it back to its anatomical home
        ln.x = ln.homeX; ln.y = ln.homeY; ln.z = ln.homeZ; ln.pinned = false
        for (const eIdx of ln.edgeIndices) {
          const le = this.layout.edges[eIdx]
          const c = computeEdgeBezierControls(this.layout.nodes[le.sourceIdx], this.layout.nodes[le.targetIdx])
          le.c1x = c.c1x; le.c1y = c.c1y; le.c1z = c.c1z
          le.c2x = c.c2x; le.c2y = c.c2y; le.c2z = c.c2z
        }
        this.buffersDirty = true
      } else {
        this.triggerCascadeFromNode(ln.node.id)
      }
    } else {
      this.resetCamera()
    }
  }

  private handleVisibilityChange = (): void => {
    this.paused = document.visibilityState === 'hidden'
    if (!this.paused && !this.disposed) {
      this.lastFramePerf = performance.now()
    }
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault()
    this.gl = null
    this.backend = 'canvas2d'
    this.fallback2dCtx = this.glCanvas.getContext('2d')
    this.callbacks.onRendererReady?.('canvas2d')
  }

  private handleResize = (): void => {
    const parent = this.glCanvas.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    const w = Math.max(280, Math.round(rect.width))
    const h = Math.max(280, Math.round(rect.height))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (w === this.width && h === this.height && dpr === this.dpr) return
    this.width = w
    this.height = h
    this.dpr = dpr

    this.glCanvas.width = Math.round(w * dpr)
    this.glCanvas.height = Math.round(h * dpr)
    this.labelCanvas.width = Math.round(w * dpr)
    this.labelCanvas.height = Math.round(h * dpr)
  }

  private bindEvents(): void {
    const el = this.labelCanvas
    el.style.cursor = 'grab'
    el.addEventListener('pointerdown', this.handlePointerDown)
    el.addEventListener('pointermove', this.handlePointerMove)
    el.addEventListener('pointerup', this.handlePointerUp)
    el.addEventListener('pointercancel', this.handlePointerUp)
    el.addEventListener('wheel', this.handleWheel, { passive: false })
    el.addEventListener('contextmenu', this.handleContextMenu)
    el.addEventListener('dblclick', this.handleDoubleClick)
    this.glCanvas.addEventListener('webglcontextlost', this.handleContextLost)
    document.addEventListener('visibilitychange', this.handleVisibilityChange)

    if (typeof ResizeObserver !== 'undefined' && this.glCanvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.handleResize())
      this.resizeObserver.observe(this.glCanvas.parentElement)
    }
  }

  private startLoop(): void {
    const tick = (perf: number) => {
      if (this.disposed) return
      this.rafId = requestAnimationFrame(tick)
      if (this.paused) return

      const dt = Math.min(0.05, Math.max(0.001, (perf - this.lastFramePerf) * 0.001))
      this.lastFramePerf = perf
      const nowSec = (perf - this.startPerf) * 0.001

      const cascadeElapsed = nowSec - this.cascadeStartTime
      const cascadeRunning = this.cascadeOriginIdx >= 0 && cascadeElapsed >= 0 && cascadeElapsed < 5.5

      this.updateCamera(dt)
      if (this.buffersDirty || cascadeRunning) {
        this.rebuildDynamicBuffers(nowSec)
      }
      this.projectNodesToScreen()

      if (this.backend === 'webgl2' && this.gl) {
        this.renderWebGL2(nowSec)
      } else {
        this.renderCanvas2DFallback(nowSec)
      }
      this.renderLabelsOverlay()
    }
    this.rafId = requestAnimationFrame(tick)
  }

  public dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    this.themeObserver?.disconnect()
    this.resizeObserver?.disconnect()

    const el = this.labelCanvas
    el.removeEventListener('pointerdown', this.handlePointerDown)
    el.removeEventListener('pointermove', this.handlePointerMove)
    el.removeEventListener('pointerup', this.handlePointerUp)
    el.removeEventListener('pointercancel', this.handlePointerUp)
    el.removeEventListener('wheel', this.handleWheel)
    el.removeEventListener('contextmenu', this.handleContextMenu)
    el.removeEventListener('dblclick', this.handleDoubleClick)
    this.glCanvas.removeEventListener('webglcontextlost', this.handleContextLost)
    document.removeEventListener('visibilitychange', this.handleVisibilityChange)

    if (this.gl) {
      if (this.shellProg) this.gl.deleteProgram(this.shellProg)
      if (this.latticeProg) this.gl.deleteProgram(this.latticeProg)
      if (this.edgeProg) this.gl.deleteProgram(this.edgeProg)
      if (this.nodeProg) this.gl.deleteProgram(this.nodeProg)
      if (this.edgeVbo) this.gl.deleteBuffer(this.edgeVbo)
      if (this.nodeInstanceVbo) this.gl.deleteBuffer(this.nodeInstanceVbo)
      if (this.shellVao) this.gl.deleteVertexArray(this.shellVao)
      if (this.latticeVao) this.gl.deleteVertexArray(this.latticeVao)
      if (this.edgeVao) this.gl.deleteVertexArray(this.edgeVao)
      if (this.nodeVao) this.gl.deleteVertexArray(this.nodeVao)
    }
  }
}
