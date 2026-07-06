// All GLSL, collected here (DESIGN §8.3). WebGL2 / GLSL ES 3.00.
// Additive blending is assumed for every pass except the background gradient.

const HEAD = "#version 300 es\nprecision highp float;\n";

// ---- shared star / anchor vertex shader (DESIGN §3.3) ----------------------
// Perspective point size, twinkle, hover boost, and search dim in one pass.
export const starVert =
  HEAD +
  `
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aSize;
layout(location = 2) in float aCategory;
layout(location = 3) in float aSeed;
layout(location = 4) in float aFlags; // bit0 = search-matched
layout(location = 5) in float aVis;  // 0 hidden, 1 normal, 2 condensed (v1.1 §1)
layout(location = 6) in float aAltSize; // condensed-star size (anchors only)

uniform mat4 uViewProj;
uniform float uTime;
uniform float uPixelRatio;
uniform float uFocalPx;
uniform int uHoverIndex;
uniform float uHoverAmount;
uniform int uSearchActive;
uniform float uPointScale; // per-pass point-size multiplier
uniform vec3 uPalette[10];
uniform int uIsAnchor;
uniform vec3 uAnchorColor;
uniform int uFilterCategory; // -1 = none; else dim other categories (legend hover)
// Expand/collapse animation over one DFS range (v1.1 §2): vertices inside
// [uAnimStart,uAnimEnd) scale+fade from uAnimOrigin as uAnimT goes 0→1.
uniform int uAnimStart;
uniform int uAnimEnd;
uniform float uAnimT;
uniform vec3 uAnimOrigin;

out vec3 vColor;
out float vBright;   // brightness multiplier
out float vAlpha;    // alpha multiplier (search dim)

void main() {
  if (aVis < 0.5) { // hidden: degenerate, clipped away
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0); vBright = 0.0; vAlpha = 0.0;
    return;
  }

  vec3 pos = aPos;
  float animFade = 1.0;
  if (gl_VertexID >= uAnimStart && gl_VertexID < uAnimEnd) {
    pos = mix(uAnimOrigin, aPos, uAnimT);
    animFade = uAnimT;
  }

  vec4 clip = uViewProj * vec4(pos, 1.0);
  gl_Position = clip;

  float w2 = mix(0.6, 1.8, fract(aSeed * 7.31));
  float tw = 0.88 + 0.12 * sin(uTime * w2 + aSeed * 6.2832);

  float size = (uIsAnchor == 1 && aVis > 1.5) ? aAltSize : aSize;
  float dist = max(clip.w, 0.5);
  float sizePx = size * (0.95 + 0.05 * tw) * uPointScale * uPixelRatio * uFocalPx / dist;

  float bright = tw;
  float alpha = animFade;

  bool matched = (int(aFlags) & 1) == 1;
  if (uSearchActive == 1) {
    if (matched) bright *= 1.6;
    else alpha *= 0.25;
  }

  if (uIsAnchor == 0 && uFilterCategory >= 0 && int(aCategory) != uFilterCategory) {
    alpha *= 0.25;
  }

  if (gl_VertexID == uHoverIndex) {
    bright *= mix(1.0, 1.5, uHoverAmount);
    sizePx *= mix(1.0, 1.35, uHoverAmount);
  }

  gl_PointSize = clamp(sizePx, 1.5, 64.0);
  vColor = (uIsAnchor == 1) ? uAnchorColor : uPalette[int(aCategory)];
  vBright = bright;
  vAlpha = alpha;
}
`;

export const starCoreFrag =
  HEAD +
  `
in vec3 vColor;
in float vBright;
in float vAlpha;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float intensity = exp(-d * d * 9.0);
  vec3 col = mix(vColor, vec3(1.0), intensity * 0.55);
  outColor = vec4(col * vBright, intensity * vAlpha);
}
`;

export const starGlowFrag =
  HEAD +
  `
in vec3 vColor;
in float vBright;
in float vAlpha;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  // Keep dense clusters readable; bloom adds the wider, thresholded halo.
  float a = 0.11 * exp(-d * d * 3.5);
  outColor = vec4(vColor * vBright, a * vAlpha);
}
`;

// Anchor core adds the diffraction cross-flare (DESIGN §3.3).
export const anchorCoreFrag =
  HEAD +
  `
in vec3 vColor;
in float vBright;
in float vAlpha;
out vec4 outColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = length(p);
  float intensity = exp(-d * d * 9.0);
  float spike = (exp(-abs(p.x) * 14.0) + exp(-abs(p.y) * 14.0)) * exp(-d * 2.0) * 0.6;
  vec3 col = mix(vColor, vec3(1.0), intensity * 0.6);
  outColor = vec4(col * vBright, (intensity + spike) * vAlpha);
}
`;

// ---- background gradient (DESIGN §3.5-1) -----------------------------------
export const bgVert =
  HEAD +
  `
out vec2 vUv;
void main() {
  // Fullscreen triangle.
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const bgFrag =
  HEAD +
  `
in vec2 vUv;
uniform vec3 uNebulaA;
uniform vec3 uNebulaB;
out vec4 outColor;
const vec3 C_CENTER = vec3(0.039, 0.055, 0.133); // #0A0E22
const vec3 C_MID    = vec3(0.016, 0.020, 0.047); // #04050C
const vec3 C_CORNER = vec3(0.008, 0.008, 0.031); // #020208
const vec3 C_PURPLE = vec3(0.051, 0.039, 0.118); // #0D0A1E

// Ashima-style 2D simplex noise, evaluated only for this static background.
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                      -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0))
                 + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
                           dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
void main() {
  float r = clamp(length(vUv - 0.5) * 2.0, 0.0, 1.4142);
  vec3 col = (r < 0.8)
    ? mix(C_CENTER, C_MID, r / 0.8)
    : mix(C_MID, C_CORNER, (r - 0.8) / 0.6142);
  // Break perfect concentricity with a subtle vertical purple wash (±3%).
  col = mix(col, C_PURPLE, 0.03 * vUv.y);
  vec2 nebulaUv = (vUv - 0.5) * vec2(3.4, 2.3) + vec2(7.1, -3.7);
  float n = snoise(nebulaUv) * 0.67 + snoise(nebulaUv * 2.03 + 4.2) * 0.33;
  float veil = smoothstep(0.05, 0.78, n) * (1.0 - smoothstep(0.55, 1.35, r));
  float mixNoise = smoothstep(-0.35, 0.5, n);
  vec3 tint = mix(uNebulaA, uNebulaB, mixNoise);
  col += tint * veil * 0.045;
  outColor = vec4(col, 1.0);
}
`;

// ---- far starfield (DESIGN §3.5-2) -----------------------------------------
export const farVert =
  HEAD +
  `
in vec3 aPos;
in float aSize;   // px
in float aSeed;
in float aTint;   // 0=white, 1=bluish
uniform mat4 uViewProjRot; // rotation-only: infinite distance
uniform float uTime;
uniform float uPixelRatio;
out float vAlpha;
out vec3 vColor;
void main() {
  gl_Position = uViewProjRot * vec4(aPos, 1.0);
  float w2 = mix(0.6, 1.8, fract(aSeed * 7.31));
  float tw = 0.94 + 0.06 * sin(uTime * w2 + aSeed * 6.2832); // half amplitude
  gl_PointSize = aSize * uPixelRatio;
  vAlpha = mix(0.35, 0.8, aSeed) * tw;
  vColor = mix(vec3(1.0), vec3(0.749, 0.831, 1.0), aTint); // white ↔ #BFD4FF
}
`;

export const farFrag =
  HEAD +
  `
in float vAlpha;
in vec3 vColor;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float a = smoothstep(1.0, 0.0, d);
  outColor = vec4(vColor, a * vAlpha);
}
`;

// ---- screen-space constellation ribbons (DESIGN §10-3) ---------------------
export const lineVert =
  HEAD +
  `
in vec3 aStart;
in vec3 aEnd;
in float aCategory;
in float aKind;   // 0=star-star MST, 1=anchor-anchor
in float aAlpha;
in float aVis;    // 0 hidden, 1 visible (v1.1 §1)
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform float uPixelRatio;
uniform vec3 uPalette[10];
uniform vec3 uAnchorColor;
uniform int uAnimStart;   // line-index range (gl_InstanceID) — v1.1 §2
uniform int uAnimEnd;
uniform float uAnimT;
uniform vec3 uAnimOrigin;
out vec4 vColor;
out float vAcross;
out float vAlong;
void main() {
  if (aVis < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vColor = vec4(0.0); vAcross = 0.0; vAlong = 0.0;
    return;
  }
  vec3 p0 = aStart;
  vec3 p1 = aEnd;
  float animFade = 1.0;
  if (gl_InstanceID >= uAnimStart && gl_InstanceID < uAnimEnd) {
    p0 = mix(uAnimOrigin, aStart, uAnimT);
    p1 = mix(uAnimOrigin, aEnd, uAnimT);
    animFade = uAnimT;
  }
  vec4 ca = uViewProj * vec4(p0, 1.0);
  vec4 cb = uViewProj * vec4(p1, 1.0);
  float along = gl_VertexID >= 2 ? 1.0 : 0.0;
  float side = (gl_VertexID == 0 || gl_VertexID == 2) ? -1.0 : 1.0;
  vec2 aNdc = ca.xy / max(ca.w, 0.0001);
  vec2 bNdc = cb.xy / max(cb.w, 0.0001);
  vec2 screenDelta = (bNdc - aNdc) * uViewport;
  vec2 screenDir = length(screenDelta) < 0.001 ? vec2(1.0, 0.0) : normalize(screenDelta);
  vec2 normal = vec2(-screenDir.y, screenDir.x);
  vec4 clip = mix(ca, cb, along);
  float halfWidth = 0.75 * uPixelRatio;
  clip.xy += normal * side * (halfWidth * 2.0 / uViewport) * clip.w;
  gl_Position = clip;
  if (aKind < 0.5) vColor = vec4(uPalette[int(aCategory)], 0.16 * aAlpha * animFade);
  else vColor = vec4(uAnchorColor, 0.09 * aAlpha * animFade);
  vAcross = side;
  vAlong = along;
}
`;

export const lineFrag =
  HEAD +
  `
in vec4 vColor;
in float vAcross;
in float vAlong;
out vec4 outColor;
void main() {
  float edge = 1.0 - smoothstep(0.25, 1.0, abs(vAcross));
  float ends = smoothstep(0.0, 0.10, vAlong) * smoothstep(0.0, 0.10, 1.0 - vAlong);
  outColor = vec4(vColor.rgb, vColor.a * edge * ends);
}
`;

// ---- bloom post-processing (DESIGN §10-1) ---------------------------------
export const postVert = bgVert;

export const copyFrag =
  HEAD +
  `
in vec2 vUv;
uniform sampler2D uTexture;
out vec4 outColor;
void main() { outColor = texture(uTexture, vUv); }
`;

export const brightFrag =
  HEAD +
  `
in vec2 vUv;
uniform sampler2D uTexture;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec3 c = texture(uTexture, vUv).rgb;
  float luma = max(max(c.r, c.g), c.b);
  float knee = smoothstep(uThreshold, min(1.0, uThreshold + 0.16), luma);
  outColor = vec4(c * knee, 1.0);
}
`;

export const blurFrag =
  HEAD +
  `
in vec2 vUv;
uniform sampler2D uTexture;
uniform vec2 uDirection;
out vec4 outColor;
void main() {
  vec3 c = texture(uTexture, vUv).rgb * 0.227027;
  c += texture(uTexture, vUv + uDirection * 1.384615).rgb * 0.316216;
  c += texture(uTexture, vUv - uDirection * 1.384615).rgb * 0.316216;
  c += texture(uTexture, vUv + uDirection * 3.230769).rgb * 0.070270;
  c += texture(uTexture, vUv - uDirection * 3.230769).rgb * 0.070270;
  outColor = vec4(c, 1.0);
}
`;

export const bloomCompositeFrag =
  HEAD +
  `
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uIntensity;
uniform float uExposure;
out vec4 outColor;
void main() {
  vec3 color = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb * uIntensity;
  vec3 mapped = 1.0 - exp(-color * uExposure);
  outColor = vec4(mapped, 1.0);
}
`;

// ---- condensed-dir halo disc (v1.1 §1) --------------------------------------
// A faint category-tinted disc hinting "there is more inside" a collapsed dir.
export const haloVert =
  HEAD +
  `
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aWorldR; // halo world radius (cluster.r * 0.6)
layout(location = 2) in float aCategory;
uniform mat4 uViewProj;
uniform float uPixelRatio;
uniform float uFocalPx;
uniform vec3 uPalette[10];
out vec3 vColor;
out float vFade;
void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  float dist = max(clip.w, 0.5);
  float px = aWorldR * 2.0 * uPixelRatio * uFocalPx / dist;
  gl_PointSize = clamp(px, 4.0, 640.0);
  // Close up, the hint has done its job — fade the disc out instead of
  // flooding the view with giant translucent circles.
  vFade = 1.0 - smoothstep(220.0, 560.0, px);
  vColor = uPalette[int(aCategory)];
}
`;

export const haloFrag =
  HEAD +
  `
in vec3 vColor;
in float vFade;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float disc = 1.0 - smoothstep(0.7, 1.0, d);
  outColor = vec4(vColor, disc * 0.06 * vFade);
}
`;

// ---- selection ring (DESIGN §3.6) ------------------------------------------
export const ringVert =
  HEAD +
  `
in vec2 aCorner; // -1..1 quad
uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uSize;
out vec2 vLocal;
void main() {
  vLocal = aCorner;
  vec3 wp = uCenter + (uRight * aCorner.x + uUp * aCorner.y) * uSize;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const ringFrag =
  HEAD +
  `
in vec2 vLocal;
uniform float uRingR;
uniform vec3 uColor;
uniform float uAlpha;
out vec4 outColor;
void main() {
  float d = length(vLocal);
  float ring = smoothstep(0.02, 0.0, abs(d - uRingR));
  outColor = vec4(uColor, ring * uAlpha);
}
`;
