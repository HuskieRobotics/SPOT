/**
 * CSS colors as sRGB, and the contrast between two, as WCAG 2.2 measures it (1.4.3; NF-9, #444).
 * Reads what a season's configuration may give a scouting button: a color code (`#f80`,
 * `#ff8800`, with or without alpha), `rgb()` or `hsl()`, or one of CSS's 148 color names. Alpha
 * is ignored. Anything else (`oklch()`, `transparent`) is unread: null.
 */

/** Red, green and blue, 0 to 255. */
export type Rgb = [number, number, number];

// From the `color-name` package (MIT), which lists CSS's named colors.
const NAMES = new Map<string, Rgb>();
{
  const table = (
    "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff " +
    "beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff " +
    "blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 " +
    "chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c " +
    "cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 " +
    "darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b " +
    "darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 " +
    "darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f " +
    "darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 " +
    "deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 " +
    "floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff " +
    "gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 " +
    "honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c " +
    "lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd " +
    "lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 " +
    "lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a " +
    "lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 " +
    "lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 " +
    "magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd " +
    "mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee " +
    "mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 " +
    "midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead " +
    "navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 " +
    "orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee " +
    "palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb " +
    "plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 " +
    "rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 " +
    "seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb " +
    "slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f " +
    "steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 " +
    "violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 " +
    "yellowgreen 9acd32 "
  )
    .trim()
    .split(" ");
  for (let i = 0; i < table.length; i += 2) NAMES.set(table[i], hexToRgb(table[i + 1]));
}

function hexToRgb(hex: string): Rgb {
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

const clamp = (x: number) => Math.min(255, Math.max(0, Math.round(x)));
const ALPHA = String.raw`(?:\s*[,/]\s*[\d.]+%?)?`;
const RGB = new RegExp(
  String.raw`^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)${ALPHA}\s*\)$`,
);
const HSL = new RegExp(
  String.raw`^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%${ALPHA}\s*\)$`,
);

/** The color `css` names, or null when it isn't one this reads. */
export function parseColor(css: string): Rgb | null {
  const s = css.trim().toLowerCase();
  const named = NAMES.get(s);
  if (named) return named;
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1];
  if (hex) return hexToRgb(hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex);
  const rgb = RGB.exec(s);
  if (rgb) {
    const channel = (v: string) => (v.endsWith("%") ? parseFloat(v) * 2.55 : parseFloat(v));
    return [clamp(channel(rgb[1])), clamp(channel(rgb[2])), clamp(channel(rgb[3]))];
  }
  const hsl = HSL.exec(s);
  if (hsl) {
    const h = (((parseFloat(hsl[1]) % 360) + 360) % 360) / 30;
    const sat = Math.min(1, parseFloat(hsl[2]) / 100);
    const light = Math.min(1, parseFloat(hsl[3]) / 100);
    const a = sat * Math.min(light, 1 - light);
    const f = (n: number) => {
      const k = (n + h) % 12;
      return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [clamp(f(0) * 255), clamp(f(8) * 255), clamp(f(4) * 255)];
  }
  return null;
}

/** WCAG's relative luminance: 0 for black, 1 for white. */
export function luminance([r, g, b]: Rgb): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG's contrast ratio, from 1 (the same) to 21 (black and white). */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text that WCAG AA asks of normal-size text: 4.5:1 (1.4.3). */
export const TEXT_CONTRAST = 4.5;

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/**
 * Black or white, whichever is easier to read on `background`. One of them always reaches 4.5:1:
 * the hardest background, near luminance 0.18, still gives 4.58:1.
 */
export function readableOn(background: Rgb): "#ffffff" | "#000000" {
  return contrast(background, WHITE) >= contrast(background, BLACK) ? "#ffffff" : "#000000";
}
