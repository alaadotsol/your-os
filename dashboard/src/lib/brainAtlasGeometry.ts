import type {
  BrainEdgeRelation,
  BrainGraphEdge,
  BrainGraphNode,
  BrainGraphPayload,
  BrainLobeId,
  ConsoleBootstrapPayload,
} from '../types'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface LobeMetadata {
  id: BrainLobeId
  code: string
  name: string
  role: string
  description: string
  /** Preferred camera yaw (rad), pitch (rad), distance for inspecting this lobe */
  camera: { yaw: number; pitch: number; zoom: number }
  /** Default semantic hex color (dark / light tuned via theme adapter) */
  colorDark: [number, number, number]
  colorLight: [number, number, number]
}

export const LOBE_ORDER: BrainLobeId[] = [
  'frontal',
  'parietal',
  'temporal',
  'occipital',
  'cerebellum',
  'stem',
]

export const LOBE_META: Record<BrainLobeId, LobeMetadata> = {
  frontal: {
    id: 'frontal',
    code: 'FRO',
    name: 'Frontal Lobe',
    role: 'Anticipation, Prep Kits & Decisions',
    description: 'Forward horizon triggers, prep kits, executive decisions, and OS evolution proposals.',
    camera: { yaw: 0.42, pitch: 0.14, zoom: 1.08 },
    colorDark: [0.96, 0.68, 0.24], // warm amber-gold
    colorLight: [0.82, 0.48, 0.08],
  },
  parietal: {
    id: 'parietal',
    code: 'PAR',
    name: 'Parietal Lobe',
    role: 'Recommendations, Rules & Synthesis',
    description: 'Playbook advice, evidence-backed recommendations, permanent AI rules, claims, and concepts.',
    camera: { yaw: 0.85, pitch: 0.52, zoom: 1.06 },
    colorDark: [0.69, 0.42, 0.98], // railway violet
    colorLight: [0.55, 0.22, 0.88],
  },
  temporal: {
    id: 'temporal',
    code: 'TEM',
    name: 'Temporal Lobe',
    role: 'People, Entities & Voice Memory',
    description: 'Canonical dossiers for people and companies paired with HeyPocket voice recordings.',
    camera: { yaw: 1.48, pitch: 0.04, zoom: 1.08 },
    colorDark: [0.22, 0.84, 0.56], // crisp emerald
    colorLight: [0.1, 0.62, 0.38],
  },
  occipital: {
    id: 'occipital',
    code: 'OCC',
    name: 'Occipital Lobe',
    role: 'Web Clips & External Research',
    description: 'Visual intake of saved articles, repos, benchmarks, and external inspiration.',
    camera: { yaw: 2.68, pitch: 0.14, zoom: 1.08 },
    colorDark: [0.35, 0.72, 0.98], // crisp sky
    colorLight: [0.14, 0.48, 0.82],
  },
  cerebellum: {
    id: 'cerebellum',
    code: 'CER',
    name: 'Cerebellum',
    role: 'Live Radar & Work Signals',
    description: 'Active operational radar items, deadlines, and curated engineering signals.',
    camera: { yaw: 2.38, pitch: -0.26, zoom: 1.15 },
    colorDark: [0.98, 0.45, 0.54], // coral rose
    colorLight: [0.84, 0.22, 0.36],
  },
  stem: {
    id: 'stem',
    code: 'STM',
    name: 'Brain Stem',
    role: 'Memory Spine & ASR Lexicon',
    description: 'Core consolidation spine, periodic rollups, and multilingual ASR vocabulary hubs.',
    camera: { yaw: 0.78, pitch: -0.34, zoom: 1.18 },
    colorDark: [0.64, 0.66, 0.76], // cool zinc-silver
    colorLight: [0.36, 0.38, 0.46],
  },
}

export const LOBE_INDEX: Record<BrainLobeId, number> = {
  frontal: 0,
  parietal: 1,
  temporal: 2,
  occipital: 3,
  cerebellum: 4,
  stem: 5,
}

export const RELATION_LABELS: Record<BrainEdgeRelation, string> = {
  anticipates: 'Anticipates',
  recommends: 'Recommends',
  evidences: 'Evidences',
  mentions: 'Mentions',
  governs: 'Governs',
  associates: 'Associates',
}

export const RELATION_COLORS_DARK: Record<BrainEdgeRelation, [number, number, number]> = {
  anticipates: [0.98, 0.72, 0.22], // amber pulse
  recommends: [0.72, 0.46, 0.99],  // violet synthesis
  evidences: [0.24, 0.86, 0.62],   // emerald grounding
  mentions: [0.44, 0.76, 0.98],    // sky association
  governs: [0.98, 0.48, 0.58],     // rose governance
  associates: [0.66, 0.68, 0.78],  // clean neutral white-matter fiber
}

export const RELATION_COLORS_LIGHT: Record<BrainEdgeRelation, [number, number, number]> = {
  anticipates: [0.84, 0.48, 0.05],
  recommends: [0.55, 0.22, 0.88],
  evidences: [0.08, 0.6, 0.38],
  mentions: [0.14, 0.48, 0.8],
  governs: [0.82, 0.2, 0.34],
  associates: [0.42, 0.44, 0.52],
}

/** Deterministic PRNG (Mulberry32) so brain layout is 100% reproducible */
function hashString(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Multi-octave meandering cortical folding (gyri crowns = +1, sulci grooves = 0).
 * Evaluated smoothly in 3D space so folds wrap naturally around the cortex with zero seams.
 */
function corticalFold(x: number, y: number, z: number): number {
  const wx = x * 4.8 + Math.sin(z * 3.1 + y * 2.4) * 0.62
  const wy = y * 5.2 + Math.cos(x * 3.4 - z * 2.7) * 0.58
  const wz = z * 4.6 + Math.sin(y * 3.6 + x * 2.9) * 0.62
  const f1 = Math.sin(wx + wy * 0.72) * Math.cos(wz - wx * 0.54)
  const f2 = Math.sin(wz * 1.45 - wy * 1.15 + 1.1) * Math.cos(wx * 1.35 + wy * 0.65)
  const f3 = Math.sin((wx - wz) * 1.9 + wy * 1.4)
  const combined = f1 * 0.52 + f2 * 0.32 + f3 * 0.16
  // Ridged gyri profile: sharp narrow sulci valleys, broad rounded gyri crowns
  const sulcus = Math.abs(combined)
  return clamp(Math.pow(sulcus, 0.62), 0, 1)
}

/**
 * Evaluates a point on one cerebral hemisphere (side = -1 left, +1 right)
 * given unit-sphere coordinates (sx, sy, sz) where sx >= 0 is lateral and sx < 0 is medial.
 */
function sampleCerebrumPoint(
  sx: number,
  sy: number,
  sz: number,
  side: -1 | 1,
  radiusScale = 1.0
): { x: number; y: number; z: number; sulcus: number; lobe: BrainLobeId } {
  // Base anatomical proportions of one cerebral hemisphere
  // Anterior = +Z, Posterior = -Z, Superior = +Y, Inferior = -Y
  const isMedial = sx < 0
  const latAmt = isMedial ? 0 : sx
  const medAmt = isMedial ? -sx : 0

  // Longitudinal taper: narrower at frontal & occipital poles, fullest in mid-posterior parietal/temporal
  const poleWidth = 1.0 - 0.24 * sz * sz + 0.08 * Math.exp(-Math.pow((sz + 0.18) / 0.55, 2))
  // Slightly wider posteriorly than anterior frontal pole
  const apWidthBias = 1.0 - 0.1 * smoothstep(0.25, 0.95, sz)

  let xLat = latAmt * 0.74 * poleWidth * apWidthBias
  // Flatten the medial wall cleanly next to the longitudinal fissure, with a subtle rounded lip
  const fissureGap = 0.032 + 0.028 * smoothstep(0.55, 1.0, Math.abs(sz))
  const medialCurve = (1.0 - Math.pow(medAmt, 0.68)) * 0.16
  let xMag = isMedial ? fissureGap + medialCurve * (1 - 0.35 * smoothstep(0.1, 0.9, medAmt)) : fissureGap + 0.13 + xLat

  // Vertical profile: tall rounded parietal crown, gentle frontal slope
  let y = sy * 0.8 + 0.15
  // Slight crown arch over parietal/motor strip
  y += 0.08 * Math.exp(-Math.pow((sz + 0.08) / 0.62, 2)) * smoothstep(-0.1, 0.85, sy)

  // Anterior-posterior length (anatomically elongated ~1.32x width)
  let z = sz * 1.34 + 0.05

  // Orbital frontal floor (underside of frontal lobe curves upward gently)
  if (sy < 0 && sz > 0.12) {
    const frontFloor = smoothstep(0.12, 0.85, sz) * smoothstep(0, -0.85, sy)
    y += 0.24 * frontFloor
  }

  // Tentorial cerebellar notch (underside of occipital lobe lifts up to cradle cerebellum)
  if (sy < 0 && sz < -0.18) {
    const notch = smoothstep(-0.18, -0.78, sz) * smoothstep(0, -0.9, sy)
    y += 0.34 * notch
  }

  // Temporal lobe thumb protrusion (inferior-lateral flank, pointing slightly forward-down)
  const tempMask =
    Math.exp(-Math.pow((sz - 0.02) / 0.44, 2)) *
    Math.exp(-Math.pow((sy + 0.42) / 0.36, 2)) *
    smoothstep(0.15, 0.72, latAmt)
  xMag += 0.16 * tempMask
  y -= 0.14 * tempMask
  z += 0.08 * tempMask

  // Sylvian fissure (lateral sulcus) subtle anatomical crease separating frontal/parietal from temporal
  const sylvianY = -0.08 - 0.22 * clamp(sz, -0.5, 0.65)
  const sylvianDist = Math.abs(sy - sylvianY)
  const sylvianMask =
    Math.exp(-Math.pow(sylvianDist / 0.11, 2)) *
    smoothstep(-0.42, -0.1, sz) *
    smoothstep(0.75, 0.35, sz) *
    smoothstep(0.32, 0.8, latAmt)

  // Central sulcus subtle diagonal crease between frontal & parietal
  const centralZ = 0.16 - 0.26 * Math.max(0, sy)
  const centralMask =
    Math.exp(-Math.pow((sz - centralZ) / 0.09, 2)) *
    smoothstep(0.05, 0.65, sy) *
    smoothstep(0.05, 0.65, latAmt)

  // Cortical folding (gyri & sulci) — softer on medial wall, crisp on outer cortex
  const foldRaw = corticalFold(side * xMag, y, z)
  const foldStrength = (isMedial ? 0.016 : 0.044) * radiusScale
  const groove = sylvianMask * 0.075 + centralMask * 0.024
  const disp = (foldRaw - 0.45) * foldStrength - groove

  const x = side * Math.max(fissureGap, (xMag + disp) * radiusScale)
  const yFinal = (y + disp * sy * 0.65) * radiusScale
  const zFinal = (z + disp * sz * 0.65) * radiusScale

  // Anatomical lobe classification on the cerebrum surface
  let lobe: BrainLobeId
  if (zFinal > 0.22 && !(yFinal < 0.04 && zFinal < 0.46 && Math.abs(x) > 0.56)) {
    lobe = 'frontal'
  } else if (zFinal < -0.62 && yFinal > -0.26) {
    lobe = 'occipital'
  } else if (yFinal < 0.12 && zFinal > -0.62 && zFinal < 0.48 && Math.abs(x) > 0.44) {
    lobe = 'temporal'
  } else {
    lobe = 'parietal'
  }

  const sulcus = clamp(foldRaw - sylvianMask * 0.55 - centralMask * 0.25, 0, 1)
  return { x, y: yFinal, z: zFinal, sulcus, lobe }
}

/** Evaluates a point on one cerebellar hemisphere (tucked beneath occipital lobe) */
function sampleCerebellumPoint(
  sx: number,
  sy: number,
  sz: number,
  side: -1 | 1,
  radiusScale = 1.0
): { x: number; y: number; z: number; sulcus: number } {
  // Flattened slightly superiorly (tentorial surface)
  const yFlat = sy > 0 ? Math.pow(sy, 0.85) * 0.24 : sy * 0.29
  const rx = 0.37
  const rz = 0.34
  // Horizontal cerebellar folia striations
  const folia = 0.5 + 0.5 * Math.sin(sy * 34.0 + sz * 5.0)
  const disp = (folia - 0.5) * 0.016 * radiusScale

  const cx = side * 0.31
  const cy = -0.44
  const cz = -0.64

  const x = cx + (sx * rx + disp * sx) * radiusScale
  const y = cy + (yFlat + disp * 0.4) * radiusScale
  const z = cz + (sz * rz + disp * sz) * radiusScale
  return { x, y, z, sulcus: folia }
}

/** Evaluates a point on the Brain Stem (Midbrain -> Pons -> Medulla) */
function sampleBrainStemPoint(
  u: number, // angle [0, 2pi]
  v: number, // 0 = top (midbrain) -> 1 = bottom (medulla)
  radiusScale = 1.0
): { x: number; y: number; z: number; sulcus: number } {
  const cosU = Math.cos(u)
  const sinU = Math.sin(u)
  // Spine curve sloping gently down & slightly posterior
  const cy = -0.14 - v * 0.94
  const cz = -0.12 - v * 0.16 + Math.sin(v * Math.PI) * 0.06
  // Prominent anterior Pons bulge around v = 0.32
  const ponsBulge = Math.exp(-Math.pow((v - 0.32) / 0.19, 2))
  const baseRadius = (0.21 - v * 0.075) * (1 + 0.28 * ponsBulge)
  const anteriorPons = sinU > 0 ? ponsBulge * sinU * 0.095 : 0
  const rx = baseRadius * (1.06 + 0.12 * ponsBulge)
  const rz = baseRadius * 0.92 + anteriorPons

  const x = cosU * rx * radiusScale
  const y = cy
  const z = cz + sinU * rz * radiusScale
  const sulcus = 0.55 + 0.25 * Math.cos(u * 2.0) * (1 - v * 0.4)
  return { x, y, z, sulcus }
}

export interface AnatomicalMeshData {
  /** Interleaved float32: [x, y, z, nx, ny, nz, lobeIdx, sulcus] (8 floats per vertex) */
  vertices: Float32Array
  indices: Uint32Array
  /** Cortical surface micro-lattice points: [x, y, z, lobeIdx, sulcus] (5 floats per point) */
  latticePoints: Float32Array
  latticeCount: number
}

let _cachedAnatomicalMesh: AnatomicalMeshData | null = null

/**
 * Generates and caches the full 3D anatomical brain mesh (2 cerebral hemispheres +
 * 2 cerebellar hemispheres + brain stem) plus a crisp cortical point lattice.
 * Runs once (~4ms) and stays cached for the entire session.
 */
export function getAnatomicalBrainMesh(): AnatomicalMeshData {
  if (_cachedAnatomicalMesh) return _cachedAnatomicalMesh

  const verts: number[] = []
  const indices: number[] = []
  const lattice: number[] = []

  const pushUvPart = (
    uSegs: number,
    vSegs: number,
    evalFn: (uIdx: number, vIdx: number) => { x: number; y: number; z: number; lobeIdx: number; sulcus: number },
    invertWinding = false
  ) => {
    const baseVertex = verts.length / 8
    const gridPos: Vec3[] = new Array((vSegs + 1) * (uSegs + 1))
    const gridMeta: Array<{ lobeIdx: number; sulcus: number }> = new Array((vSegs + 1) * (uSegs + 1))

    for (let iv = 0; iv <= vSegs; iv++) {
      for (let iu = 0; iu <= uSegs; iu++) {
        const idx = iv * (uSegs + 1) + iu
        const p = evalFn(iu, iv)
        gridPos[idx] = { x: p.x, y: p.y, z: p.z }
        gridMeta[idx] = { lobeIdx: p.lobeIdx, sulcus: p.sulcus }
      }
    }

    // Smooth vertex normals via central grid differences
    for (let iv = 0; iv <= vSegs; iv++) {
      for (let iu = 0; iu <= uSegs; iu++) {
        const idx = iv * (uSegs + 1) + iu
        const p = gridPos[idx]
        const iuPrev = iu === 0 ? uSegs - 1 : iu - 1
        const iuNext = iu === uSegs ? 1 : iu + 1
        const ivPrev = Math.max(0, iv - 1)
        const ivNext = Math.min(vSegs, iv + 1)

        const pU1 = gridPos[iv * (uSegs + 1) + iuPrev]
        const pU2 = gridPos[iv * (uSegs + 1) + iuNext]
        const pV1 = gridPos[ivPrev * (uSegs + 1) + iu]
        const pV2 = gridPos[ivNext * (uSegs + 1) + iu]

        const tux = pU2.x - pU1.x
        const tuy = pU2.y - pU1.y
        const tuz = pU2.z - pU1.z
        const tvx = pV2.x - pV1.x
        const tvy = pV2.y - pV1.y
        const tvz = pV2.z - pV1.z

        let nx = tuy * tvz - tuz * tvy
        let ny = tuz * tvx - tux * tvz
        let nz = tux * tvy - tuy * tvx
        if (invertWinding) {
          nx = -nx
          ny = -ny
          nz = -nz
        }
        let len = Math.hypot(nx, ny, nz)
        if (len < 1e-5) {
          // Pole fallback normal so zero vertices ever produce NaN in normalize(vNormal)
          nx = 0
          ny = iv === 0 ? 1 : -1
          nz = 0
          len = 1
        }
        verts.push(p.x, p.y, p.z, nx / len, ny / len, nz / len, gridMeta[idx].lobeIdx, gridMeta[idx].sulcus)
      }
    }

    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = baseVertex + iv * (uSegs + 1) + iu
        const b = a + 1
        const c = a + (uSegs + 1)
        const d = c + 1
        if (invertWinding) {
          indices.push(a, b, c, b, d, c)
        } else {
          indices.push(a, c, b, b, c, d)
        }
      }
    }
  }

  // 1. Left & Right Cerebral Hemispheres
  const hemiU = 38
  const hemiV = 28
  for (const side of [-1, 1] as const) {
    pushUvPart(
      hemiU,
      hemiV,
      (iu, iv) => {
        const theta = (iu / hemiU) * Math.PI * 2
        const phi = (iv / hemiV) * Math.PI
        const sinP = Math.sin(phi)
        const sx = Math.cos(theta) * sinP
        const sy = Math.cos(phi)
        const sz = Math.sin(theta) * sinP
        const p = sampleCerebrumPoint(sx, sy, sz, side, 1.0)
        return { x: p.x, y: p.y, z: p.z, lobeIdx: LOBE_INDEX[p.lobe], sulcus: p.sulcus }
      },
      side === -1
    )

    // Cortical Fibonacci lattice dots for crisp atlas depth
    const dotsPerHemi = 540
    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < dotsPerHemi; i++) {
      const sy = 1 - (i / (dotsPerHemi - 1)) * 2
      const r = Math.sqrt(Math.max(0, 1 - sy * sy))
      const theta = golden * i + (side === 1 ? 0.5 : 0)
      const sx = Math.cos(theta) * r
      const sz = Math.sin(theta) * r
      // Skip medial wall interior dots so the fissure stays super crisp
      if (sx < -0.35) continue
      const p = sampleCerebrumPoint(sx, sy, sz, side, 1.008)
      lattice.push(p.x, p.y, p.z, LOBE_INDEX[p.lobe], p.sulcus)
    }
  }

  // 2. Left & Right Cerebellum Hemispheres
  const cerU = 22
  const cerV = 16
  for (const side of [-1, 1] as const) {
    pushUvPart(
      cerU,
      cerV,
      (iu, iv) => {
        const theta = (iu / cerU) * Math.PI * 2
        const phi = (iv / cerV) * Math.PI
        const sinP = Math.sin(phi)
        const sx = Math.cos(theta) * sinP
        const sy = Math.cos(phi)
        const sz = Math.sin(theta) * sinP
        const p = sampleCerebellumPoint(sx, sy, sz, side, 1.0)
        return { x: p.x, y: p.y, z: p.z, lobeIdx: LOBE_INDEX.cerebellum, sulcus: p.sulcus }
      },
      false
    )

    const dotsPerCer = 110
    const golden = Math.PI * (3 - Math.sqrt(5))
    for (let i = 0; i < dotsPerCer; i++) {
      const sy = 1 - (i / (dotsPerCer - 1)) * 2
      const r = Math.sqrt(Math.max(0, 1 - sy * sy))
      const theta = golden * i
      const p = sampleCerebellumPoint(Math.cos(theta) * r, sy, Math.sin(theta) * r, side, 1.01)
      lattice.push(p.x, p.y, p.z, LOBE_INDEX.cerebellum, p.sulcus)
    }
  }

  // 3. Brain Stem
  const stemU = 20
  const stemV = 16
  pushUvPart(
    stemU,
    stemV,
    (iu, iv) => {
      const u = (iu / stemU) * Math.PI * 2
      const v = iv / stemV
      const p = sampleBrainStemPoint(u, v, 1.0)
      return { x: p.x, y: p.y, z: p.z, lobeIdx: LOBE_INDEX.stem, sulcus: p.sulcus }
    },
    true
  )
  for (let i = 0; i < 90; i++) {
    const v = 0.06 + (i / 90) * 0.88
    const u = (i * 2.39996) % (Math.PI * 2)
    const p = sampleBrainStemPoint(u, v, 1.015)
    lattice.push(p.x, p.y, p.z, LOBE_INDEX.stem, p.sulcus)
  }

  _cachedAnatomicalMesh = {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
    latticePoints: new Float32Array(lattice),
    latticeCount: lattice.length / 5,
  }
  return _cachedAnatomicalMesh
}

/**
 * Generates an anatomically faithful initial 3D position strictly inside the node's lobe.
 */
function sampleNodePositionInLobe(
  node: BrainGraphNode,
  indexInLobe: number,
  totalInLobe: number
): Vec3 {
  const rng = mulberry32(hashString(node.id))
  const side: -1 | 1 = node.hemisphere === 0 ? (rng() < 0.5 ? -1 : 1) : node.hemisphere
  const frac = totalInLobe > 1 ? (indexInLobe + 0.5) / totalInLobe : 0.5
  const golden = 2.399963229728653
  const angle = indexInLobe * golden + rng() * 0.35

  // High-salience nodes sit nearer the cortical ribbon (0.76..0.91); supporting nodes sit slightly deeper (0.58..0.82)
  const depth = 0.62 + 0.27 * clamp(node.weight, 0.3, 1.0) + (rng() - 0.5) * 0.08

  if (node.lobe === 'stem') {
    const v = 0.14 + frac * 0.72
    const u = angle
    const p = sampleBrainStemPoint(u, v, 0.68 + rng() * 0.24)
    return { x: p.x, y: p.y, z: p.z }
  }

  if (node.lobe === 'cerebellum') {
    const sy = -0.55 + frac * 1.15
    const r = Math.sqrt(Math.max(0.05, 1 - sy * sy))
    const sx = Math.cos(angle) * r
    const sz = Math.sin(angle) * r
    const p = sampleCerebellumPoint(sx, sy, sz, side, depth * 0.92)
    return { x: p.x, y: p.y, z: p.z }
  }

  // Cerebral lobes: sample targeted unit-sphere sector and project via sampleCerebrumPoint
  let sx = 0.5
  let sy = 0.2
  let sz = 0.2

  if (node.lobe === 'frontal') {
    // Anterior (+Z): sz in [0.24, 0.95], sy in [-0.25, 0.78]
    sz = 0.26 + frac * 0.68 + (rng() - 0.5) * 0.08
    const maxR = Math.sqrt(Math.max(0.08, 1 - sz * sz))
    const theta = angle
    sy = clamp(0.18 + Math.sin(theta) * maxR * 0.78, -0.25, 0.85)
    sx = clamp(Math.abs(Math.cos(theta)) * maxR * 0.92, 0.04, 0.96)
  } else if (node.lobe === 'parietal') {
    // Superior-mid (+Y, -0.55 < sz < 0.24)
    sz = -0.52 + frac * 0.74 + (rng() - 0.5) * 0.08
    const theta = angle
    sy = clamp(0.32 + Math.abs(Math.sin(theta)) * 0.62, 0.2, 0.95)
    const rem = Math.sqrt(Math.max(0.06, 1 - sy * sy - sz * sz * 0.45))
    sx = clamp(0.12 + Math.abs(Math.cos(theta)) * rem * 0.92, 0.05, 0.96)
  } else if (node.lobe === 'temporal') {
    // Lateral-inferior flank: high sx, negative-to-low sy, mid sz
    sz = -0.44 + frac * 0.8 + (rng() - 0.5) * 0.08
    sy = clamp(-0.56 + (rng() * 0.56), -0.64, 0.04)
    sx = clamp(0.62 + rng() * 0.34, 0.54, 0.98)
  } else {
    // Occipital: posterior (-Z): sz in [-0.95, -0.52]
    sz = -0.94 + frac * 0.44 + (rng() - 0.5) * 0.06
    const maxR = Math.sqrt(Math.max(0.08, 1 - sz * sz))
    const theta = angle
    sy = clamp(0.08 + Math.sin(theta) * maxR * 0.72, -0.32, 0.72)
    sx = clamp(0.12 + Math.abs(Math.cos(theta)) * maxR * 0.88, 0.05, 0.92)
  }

  const len = Math.hypot(sx, sy, sz) || 1
  const p = sampleCerebrumPoint(sx / len, sy / len, sz / len, side, depth)
  return { x: p.x, y: p.y, z: p.z }
}

export interface LayoutNode {
  node: BrainGraphNode
  index: number
  x: number
  y: number
  z: number
  /** Home anchor inside anatomical lobe so relaxation never escapes brain shape */
  homeX: number
  homeY: number
  homeZ: number
  pinned: boolean
  degree: number
  neighbors: number[]
  edgeIndices: number[]
}

export interface LayoutEdge {
  edge: BrainGraphEdge
  index: number
  sourceIdx: number
  targetIdx: number
  /** Cubic bezier control points: p0, p1, p2, p3 */
  c1x: number
  c1y: number
  c1z: number
  c2x: number
  c2y: number
  c2z: number
}

export interface BrainAtlasLayout {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  nodeById: Map<string, LayoutNode>
}

export function computeEdgeBezierControls(
  a: { x: number; y: number; z: number; node: BrainGraphNode },
  b: { x: number; y: number; z: number; node: BrainGraphNode }
): { c1x: number; c1y: number; c1z: number; c2x: number; c2y: number; c2z: number } {
  const crossHemisphere = a.x * b.x < -0.025 && a.node.lobe !== 'stem' && b.node.lobe !== 'stem'
  if (crossHemisphere) {
    // Route smoothly through the corpus callosum bridge (x≈0, y≈0.12)
    const midZ = (a.z + b.z) * 0.38
    const bridgeY = 0.12 + (a.y + b.y) * 0.14
    return {
      c1x: a.x * 0.22,
      c1y: a.y * 0.45 + bridgeY * 0.55,
      c1z: a.z * 0.55 + midZ * 0.45,
      c2x: b.x * 0.22,
      c2y: b.y * 0.45 + bridgeY * 0.55,
      c2z: b.z * 0.55 + midZ * 0.45,
    }
  }
  // Subcortical white-matter arc curving gently inward
  const inward = 0.72
  return {
    c1x: (a.x * 0.66 + b.x * 0.34) * inward,
    c1y: (a.y * 0.66 + b.y * 0.34) * inward + 0.04,
    c1z: (a.z * 0.66 + b.z * 0.34) * inward,
    c2x: (a.x * 0.34 + b.x * 0.66) * inward,
    c2y: (a.y * 0.34 + b.y * 0.66) * inward + 0.04,
    c2z: (a.z * 0.34 + b.z * 0.66) * inward,
  }
}

export function buildBrainAtlasLayout(payload: BrainGraphPayload): BrainAtlasLayout {
  const byLobeCount: Record<BrainLobeId, number> = {
    frontal: 0,
    parietal: 0,
    temporal: 0,
    occipital: 0,
    cerebellum: 0,
    stem: 0,
  }
  const byLobeSeen: Record<BrainLobeId, number> = {
    frontal: 0,
    parietal: 0,
    temporal: 0,
    occipital: 0,
    cerebellum: 0,
    stem: 0,
  }
  for (const n of payload.nodes) {
    byLobeCount[n.lobe] = (byLobeCount[n.lobe] || 0) + 1
  }

  const layoutNodes: LayoutNode[] = []
  const nodeById = new Map<string, LayoutNode>()

  for (let i = 0; i < payload.nodes.length; i++) {
    const node = payload.nodes[i]
    const idxInLobe = byLobeSeen[node.lobe]++
    const pos = sampleNodePositionInLobe(node, idxInLobe, byLobeCount[node.lobe])
    const ln: LayoutNode = {
      node,
      index: i,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      homeX: pos.x,
      homeY: pos.y,
      homeZ: pos.z,
      pinned: false,
      degree: 0,
      neighbors: [],
      edgeIndices: [],
    }
    layoutNodes.push(ln)
    nodeById.set(node.id, ln)
  }

  const layoutEdges: LayoutEdge[] = []
  for (let i = 0; i < payload.edges.length; i++) {
    const e = payload.edges[i]
    const s = nodeById.get(e.source)
    const t = nodeById.get(e.target)
    if (!s || !t || s.index === t.index) continue
    const eIdx = layoutEdges.length
    s.degree += 1
    t.degree += 1
    s.neighbors.push(t.index)
    t.neighbors.push(s.index)
    s.edgeIndices.push(eIdx)
    t.edgeIndices.push(eIdx)
    layoutEdges.push({
      edge: e,
      index: eIdx,
      sourceIdx: s.index,
      targetIdx: t.index,
      c1x: 0,
      c1y: 0,
      c1z: 0,
      c2x: 0,
      c2y: 0,
      c2z: 0,
    })
  }

  // Fast 18-iteration relaxation: cluster connected ideas while avoiding overlap and respecting lobe anatomy
  const N = layoutNodes.length
  const fx = new Float32Array(N)
  const fy = new Float32Array(N)
  const fz = new Float32Array(N)
  const minDist = 0.145
  const minDistSq = minDist * minDist

  for (let iter = 0; iter < 18; iter++) {
    fx.fill(0)
    fy.fill(0)
    fz.fill(0)

    // Pairwise short-range repulsion
    for (let i = 0; i < N; i++) {
      const a = layoutNodes[i]
      for (let j = i + 1; j < N; j++) {
        const b = layoutNodes[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const dz = a.z - b.z
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 < minDistSq && d2 > 1e-6) {
          const d = Math.sqrt(d2)
          const push = ((minDist - d) / d) * 0.24
          fx[i] += dx * push
          fy[i] += dy * push
          fz[i] += dz * push
          fx[j] -= dx * push
          fy[j] -= dy * push
          fz[j] -= dz * push
        }
      }
    }

    // Gentle attraction along edges within same lobe/hemisphere so related ideas form clean visual clusters
    for (let i = 0; i < layoutEdges.length; i++) {
      const le = layoutEdges[i]
      const a = layoutNodes[le.sourceIdx]
      const b = layoutNodes[le.targetIdx]
      const sameLobe = a.node.lobe === b.node.lobe
      const pull = (sameLobe ? 0.045 : 0.012) * le.edge.strength
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      fx[le.sourceIdx] += dx * pull
      fy[le.sourceIdx] += dy * pull
      fz[le.sourceIdx] += dz * pull
      fx[le.targetIdx] -= dx * pull
      fy[le.targetIdx] -= dy * pull
      fz[le.targetIdx] -= dz * pull
    }

    // Elastic tether back to anatomical lobe home so silhouette stays unmistakable
    for (let i = 0; i < N; i++) {
      const a = layoutNodes[i]
      fx[i] += (a.homeX - a.x) * 0.24
      fy[i] += (a.homeY - a.y) * 0.24
      fz[i] += (a.homeZ - a.z) * 0.24
      a.x += clamp(fx[i], -0.06, 0.06)
      a.y += clamp(fy[i], -0.06, 0.06)
      a.z += clamp(fz[i], -0.06, 0.06)
      // Preserve medial longitudinal fissure separation
      if (a.node.lobe !== 'stem' && Math.abs(a.x) < 0.065) {
        a.x = (a.homeX >= 0 ? 1 : -1) * 0.065
      }
    }
  }

  for (let i = 0; i < layoutEdges.length; i++) {
    const le = layoutEdges[i]
    const c = computeEdgeBezierControls(layoutNodes[le.sourceIdx], layoutNodes[le.targetIdx])
    le.c1x = c.c1x
    le.c1y = c.c1y
    le.c1z = c.c1z
    le.c2x = c.c2x
    le.c2y = c.c2y
    le.c2z = c.c2z
  }

  return { nodes: layoutNodes, edges: layoutEdges, nodeById }
}

/**
 * Instant zero-latency fallback graph synthesized directly from ConsoleBootstrapPayload
 * so the 3D Brain renders on frame 1 before /api/memory/brain-graph returns.
 */
export function buildBootstrapBrainGraph(payload: ConsoleBootstrapPayload): BrainGraphPayload {
  const nodes: BrainGraphNode[] = [
    {
      id: 'hub:cortex_spine',
      kind: 'hub',
      lobe: 'stem',
      hemisphere: 0,
      title: 'Memory Spine & 5h Sync',
      subtitle: 'Core routing hub',
      summary: 'Vectorless long-term memory routing engine.',
      weight: 0.96,
    },
  ]
  const edges: BrainGraphEdge[] = []

  const entries = (payload.brain_entries || []).filter((e) => !e.archived).slice(0, 70)
  for (const e of entries) {
    const lobe: BrainLobeId =
      e.entry_type === 'prep_kit' || e.entry_type === 'decision'
        ? 'frontal'
        : e.entry_type === 'recording' || e.entry_type === 'person'
          ? 'temporal'
          : e.entry_type === 'clip'
            ? 'occipital'
            : 'parietal'
    const kind =
      e.entry_type === 'prep_kit'
        ? 'prep_kit'
        : e.entry_type === 'decision'
          ? 'decision'
          : e.entry_type === 'recording' || e.entry_type === 'person'
            ? 'recording'
            : e.entry_type === 'clip'
              ? 'clip'
              : 'note'
    nodes.push({
      id: `brain:${e.id}`,
      kind,
      lobe,
      hemisphere: e.id % 2 === 0 ? 1 : -1,
      title: e.title,
      subtitle: e.entry_type.replace(/_/g, ' '),
      summary: e.user_note || e.summary || '',
      detail: e.content || '',
      source: e.source,
      url: e.source_url || '',
      date: e.recorded_at,
      tags: e.tags || [],
      people: e.people || [],
      weight: e.pinned ? 0.85 : kind === 'prep_kit' ? 0.84 : 0.62,
      pulse: kind === 'prep_kit',
      brainEntryId: e.id,
    })
  }

  for (const ins of (payload.insights || []).filter((i) => i.status === 'active').slice(0, 14)) {
    nodes.push({
      id: `insight:${ins.id}`,
      kind: 'recommendation',
      lobe: 'parietal',
      hemisphere: ins.domain === 'tech' || ins.domain === 'tax' || ins.domain === 'money' ? -1 : 1,
      title: ins.title,
      subtitle: `${ins.kind} · ${ins.domain}`,
      summary: ins.summary || '',
      detail: ins.evidence || '',
      status: ins.status,
      domain: ins.domain,
      weight: 0.86,
      pulse: true,
      insightId: ins.id,
    })
    edges.push({
      id: `boot_i_${ins.id}`,
      source: 'hub:cortex_spine',
      target: `insight:${ins.id}`,
      relation: 'recommends',
      strength: 0.55,
      directed: true,
    })
  }

  for (const r of (payload.life_radar || []).filter((x) => x.status === 'active' || x.status === 'waiting').slice(0, 10)) {
    nodes.push({
      id: `radar:${r.id}`,
      kind: 'radar',
      lobe: 'cerebellum',
      hemisphere: 1,
      title: r.title,
      subtitle: `${r.category} · ${r.due_date || r.status}`,
      summary: r.summary || '',
      status: r.status,
      date: r.due_date,
      weight: 0.76,
      pulse: r.urgency === 'urgent',
      radarId: r.id,
    })
    edges.push({
      id: `boot_r_${r.id}`,
      source: `radar:${r.id}`,
      target: 'hub:cortex_spine',
      relation: 'anticipates',
      strength: 0.6,
      directed: true,
    })
  }

  const byLobe: Record<BrainLobeId, number> = {
    frontal: 0,
    parietal: 0,
    temporal: 0,
    occipital: 0,
    cerebellum: 0,
    stem: 0,
  }
  const byKind: Record<string, number> = {}
  for (const n of nodes) {
    byLobe[n.lobe] += 1
    byKind[n.kind] = (byKind[n.kind] || 0) + 1
  }

  return {
    generated_at: new Date().toISOString(),
    nodes,
    edges,
    stats: {
      total_nodes: nodes.length,
      total_edges: edges.length,
      by_lobe: byLobe,
      by_kind: byKind,
      anticipation_ready: 0,
      recommendations_active: (payload.insights || []).filter((i) => i.status === 'active').length,
      pending_claims: 0,
      proposed_evolution: 0,
      lexicon_terms: 0,
    },
  }
}
