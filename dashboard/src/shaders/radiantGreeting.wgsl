struct Params {
  time: f32,
  hover: f32,
  aspect: f32,
  isLight: f32,
  mouse: vec2f,
  velocity: vec2f,
  bgColor: vec4f,
  accentColor: vec4f,
  warmColor: vec4f,
}

@group(0) @binding(0) var<uniform> params: Params;

const PI: f32 = 3.14159265359;
const TAU: f32 = 6.28318530718;

fn hash21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn rot2(a: f32) -> mat2x2<f32> {
  let c = cos(a);
  let s = sin(a);
  return mat2x2<f32>(c, -s, s, c);
}

fn sdCapsule(p: vec2f, a: vec2f, b: vec2f, r: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let t = params.time;
  let asp = max(params.aspect, 0.5);

  // Aspect-corrected coordinates with origin centered vertically
  let p = vec2f((uv.x - 0.5) * asp, uv.y - 0.5);
  let m = vec2f((params.mouse.x - 0.5) * asp, params.mouse.y - 0.5);

  // Smooth sun center driven directly by damped spring in JS (zero snap on leave)
  let sunCenter = m;
  let rel = p - sunCenter;
  let distSun = length(rel);

  // Rotate the 6-ray BrandMark aperture gently + respond to horizontal pointer sweep
  let spin = t * 0.14 + params.velocity.x * 1.4;
  let rRel = rot2(spin) * rel;

  // Fold polar space into 6 symmetric 60-degree sectors matching BrandMark.tsx
  let angle = atan2(rRel.y, rRel.x);
  let sector = TAU / 6.0;
  let foldedAngle = abs(((angle + sector * 0.5) % sector + sector) % sector - sector * 0.5);
  let radialLen = length(rRel);
  let foldedP = vec2f(cos(foldedAngle), sin(foldedAngle)) * radialLen;

  // 6 luminous rounded rays (matching the BrandMark proportions)
  let scale = 0.24 + params.hover * 0.025;
  let rayDist = sdCapsule(
    foldedP,
    vec2f(scale * 0.34, 0.0),
    vec2f(scale * 1.18, 0.0),
    scale * 0.095
  );

  let rayCore = smoothstep(0.016, -0.008, rayDist);
  let rayBloom = exp(-max(rayDist, 0.0) * 14.0) * 0.42;
  let rayHalo = exp(-max(rayDist, 0.0) * 5.2) * 0.16;

  // Volumetric soft beams extending along the 6 ray directions
  let beamAngle = cos(foldedAngle * 6.0) * 0.5 + 0.5;
  let beamFalloff = exp(-distSun * 2.15) * pow(beamAngle, 4.0) * (0.24 + params.hover * 0.14);

  // Warm central aperture glow (matching BrandMark #FDE8C8)
  let coreGlow = exp(-distSun * distSun * 4.2) * (0.34 + params.hover * 0.12);
  let wideAtmosphere = exp(-distSun * 1.25) * 0.16;

  // Silky flowing atmospheric light ribbons modulated by cursor proximity
  let distMouse = length(p - m);
  let cursorPull = exp(-distMouse * distMouse * 3.8);
  let waveCoord = vec2f(p.x * 1.6 - t * 0.22, p.y * 2.8 + sin(p.x * 1.9 + t * 0.35) * 0.32);
  let ribbon1 = exp(-abs(waveCoord.y + sin(waveCoord.x * 1.35 + cursorPull * 1.4) * 0.42) * 3.6);
  let ribbon2 = exp(-abs(waveCoord.y - 0.35 + cos(waveCoord.x * 1.1 - t * 0.18 - cursorPull * 1.1) * 0.38) * 4.4);
  let silkField = (ribbon1 * 0.14 + ribbon2 * 0.09) * (0.75 + cursorPull * 0.75);

  // Subtle interactive cursor spotlight
  let cursorSpot = exp(-distMouse * distMouse * 7.5) * (0.12 + params.hover * 0.16);
  let speedEnergy = clamp(length(params.velocity) * 2.2, 0.0, 0.35);

  let base = params.bgColor.rgb;
  let warm = params.warmColor.rgb;
  let accent = params.accentColor.rgb;
  let warmTint = mix(warm, accent, 0.28);

  var col = base;

  if (params.isLight > 0.5) {
    // Light theme: soft sunlit parchment & delicate brand tint
    let warmWash = mix(base, warm, 0.42);
    let accentWash = mix(base, accent, 0.22);
    col = mix(col, accentWash, clamp(silkField * 0.85 + wideAtmosphere * 0.5, 0.0, 0.55));
    col = mix(col, warmWash, clamp(coreGlow * 0.95 + beamFalloff * 0.8 + cursorSpot * 0.7, 0.0, 0.75));
    col = mix(col, mix(warm, vec3f(1.0, 0.99, 0.96), 0.55), clamp(rayBloom * 0.6 + rayCore * 0.55, 0.0, 0.65));
  } else {
    // Dark theme: deep carbon with luminous #FDE8C8 radiant glow & brand accent depth
    col += accent * (silkField * 0.68 + wideAtmosphere * 0.28 + speedEnergy * cursorSpot * 0.55);
    col += warmTint * (rayHalo + beamFalloff * 0.85 + cursorSpot * 0.72);
    col += warm * (coreGlow * 0.72 + rayBloom * 0.82 + rayCore * 0.44);

    // Keep left greeting typography region calm and crisp for contrast
    let leftContrastGuard = smoothstep(0.0, 0.42, uv.x);
    col = mix(mix(base, col, 0.62), col, leftContrastGuard);
  }

  // Subtle edge vignette for tactile depth
  let edgeX = smoothstep(0.0, 0.06, uv.x) * smoothstep(1.0, 0.94, uv.x);
  let edgeY = smoothstep(0.0, 0.12, uv.y) * smoothstep(1.0, 0.88, uv.y);
  let borderRim = (1.0 - edgeX * edgeY) * (0.04 + params.hover * 0.04);
  if (params.isLight < 0.5) {
    col += warmTint * borderRim * cursorPull;
  }

  // Fine dither to prevent 8-bit gradient banding
  let grain = (hash21(uv * vec2f(1024.0, 512.0) + fract(t)) - 0.5) / 255.0;
  col = clamp(col + vec3f(grain), vec3f(0.0), vec3f(1.0));

  return vec4f(col, 1.0);
}
