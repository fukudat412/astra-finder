// Category palette and names (DESIGN §3.2). Order is normative — index === category.

export const CATEGORY_HEX = [
  "#6FE7FF", // 0 code
  "#FFF2C9", // 1 document
  "#E39FFF", // 2 image
  "#FFC46B", // 3 audio
  "#FF8A7A", // 4 video
  "#EAD97C", // 5 archive
  "#7BEFB2", // 6 data
  "#B9C4E8", // 7 binary
  "#8FA0FF", // 8 config
  "#C9D2E8", // 9 other
] as const;

export const CATEGORY_NAMES = [
  "code",
  "docs",
  "images",
  "audio",
  "video",
  "archives",
  "data",
  "binary",
  "config",
  "other",
] as const;

export const ANCHOR_HEX = "#FFE3B3"; // warm gold-white main-star color

export const KIND_FILE = 0;
export const KIND_DIR = 1;

/** sRGB hex → linear-space [r,g,b] in 0..1 for additive GLSL blending. */
export function srgbToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const to = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [to((n >> 16) & 255), to((n >> 8) & 255), to(n & 255)];
}

/** Flat Float32Array(30): 10 categories × rgb, linearized, for uPalette. */
export function paletteLinear(): Float32Array {
  const out = new Float32Array(30);
  for (let i = 0; i < 10; i++) {
    const [r, g, b] = srgbToLinear(CATEGORY_HEX[i]);
    out[i * 3] = r;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = b;
  }
  return out;
}
