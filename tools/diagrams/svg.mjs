/**
 * Renders a generated .excalidraw scene to a static SVG preview.
 *
 * Excalidraw files need the Excalidraw app to view. The previews let anyone -
 * including a reviewer on a phone - see the diagram straight from the repo, and
 * let this toolchain check its own layout instead of trusting coordinates.
 *
 * Only the element types tools/diagrams/excalidraw.mjs emits are supported:
 * rectangle, ellipse, text, arrow.
 *
 * Usage: node tools/diagrams/svg.mjs --dir <dir-of-excalidraw-files>
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FONTS = {
  1: "'Segoe Print','Bradley Hand','Comic Sans MS',cursive",
  2: "'Helvetica Neue',Helvetica,Arial,sans-serif",
  3: "'Cascadia Code',Consolas,'Courier New',monospace",
  5: "'Segoe Print','Bradley Hand',cursive",
  6: "'Helvetica Neue',Helvetica,Arial,sans-serif",
  8: "'Comic Sans MS',cursive",
};

const escape = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function bounds(elements) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (el.type === 'arrow' || el.type === 'line') {
      for (const [px, py] of el.points) {
        minX = Math.min(minX, el.x + px);
        minY = Math.min(minY, el.y + py);
        maxX = Math.max(maxX, el.x + px);
        maxY = Math.max(maxY, el.y + py);
      }
      continue;
    }
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.width);
    maxY = Math.max(maxY, el.y + el.height);
  }
  return { minX, minY, maxX, maxY };
}

function renderText(el, { halo = false } = {}) {
  const lines = String(el.text).split('\n');
  const family = FONTS[el.fontFamily] ?? FONTS[2];
  const size = el.fontSize;
  const lh = (el.lineHeight ?? 1.25) * size;
  let anchor = 'start';
  let x = el.x;
  if (el.textAlign === 'center') {
    anchor = 'middle';
    x = el.x + el.width / 2;
  } else if (el.textAlign === 'right') {
    anchor = 'end';
    x = el.x + el.width;
  }
  const parts = lines.map((line, i) => {
    const y = el.y + i * lh + size * 0.82;
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${el.strokeColor}" font-family="${family}" font-size="${size}" text-anchor="${anchor}" xml:space="preserve">${escape(line)}</text>`;
  });
  // Excalidraw breaks the line where a labelled arrow's text sits; this preview
  // has no such gap, so a halo keeps the label legible over the stroke.
  const backdrop = halo
    ? `<rect x="${(el.x - 4).toFixed(1)}" y="${(el.y - 2).toFixed(1)}" width="${(el.width + 8).toFixed(1)}" height="${(el.height + 4).toFixed(1)}" rx="3" fill="#ffffff" fill-opacity="0.88" />`
    : '';
  return backdrop + parts.join('');
}

function renderArrow(el) {
  const pts = el.points.map(([px, py]) => [el.x + px, el.y + py]);
  const dash = el.strokeStyle === 'dashed' ? ' stroke-dasharray="9 7"' : el.strokeStyle === 'dotted' ? ' stroke-dasharray="2 6"' : '';
  const path = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const head = (from, to, color) => {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const size = 12;
    const spread = 0.42;
    const a = [to[0] - size * Math.cos(angle - spread), to[1] - size * Math.sin(angle - spread)];
    const b = [to[0] - size * Math.cos(angle + spread), to[1] - size * Math.sin(angle + spread)];
    return `<polygon points="${to[0].toFixed(1)},${to[1].toFixed(1)} ${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)}" fill="${color}" />`;
  };
  let out = `<path d="${path}" fill="none" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dash} />`;
  if (el.endArrowhead) out += head(pts[pts.length - 2], pts[pts.length - 1], el.strokeColor);
  if (el.startArrowhead) out += head(pts[1], pts[0], el.strokeColor);
  return out;
}

function renderShape(el) {
  const dash = el.strokeStyle === 'dashed' ? ' stroke-dasharray="10 8"' : '';
  const fill = el.backgroundColor === 'transparent' ? 'none' : el.backgroundColor;
  if (el.type === 'ellipse') {
    return `<ellipse cx="${(el.x + el.width / 2).toFixed(1)}" cy="${(el.y + el.height / 2).toFixed(1)}" rx="${(el.width / 2).toFixed(1)}" ry="${(el.height / 2).toFixed(1)}" fill="${fill}" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}"${dash} />`;
  }
  const r = el.roundness ? Math.min(16, el.width / 8, el.height / 4) : 0;
  return `<rect x="${el.x.toFixed(1)}" y="${el.y.toFixed(1)}" width="${el.width.toFixed(1)}" height="${el.height.toFixed(1)}" rx="${r.toFixed(1)}" fill="${fill}" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}"${dash} />`;
}

export function sceneToSvg(scene) {
  const els = scene.elements.filter((el) => !el.isDeleted);
  const { minX, minY, maxX, maxY } = bounds(els);
  const pad = 40;
  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  const arrowIds = new Set(els.filter((el) => el.type === 'arrow' || el.type === 'line').map((el) => el.id));
  const body = els
    .map((el) => {
      if (el.type === 'text') return renderText(el, { halo: arrowIds.has(el.containerId) });
      if (el.type === 'arrow' || el.type === 'line') return renderArrow(el);
      return renderShape(el);
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${(minX - pad).toFixed(1)} ${(minY - pad).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}">
<rect x="${(minX - pad).toFixed(1)}" y="${(minY - pad).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${scene.appState?.viewBackgroundColor ?? '#ffffff'}" />
${body}
</svg>
`;
}

function main(argv) {
  const dirFlag = argv.indexOf('--dir');
  if (dirFlag === -1) {
    console.error('usage: node tools/diagrams/svg.mjs --dir <dir>');
    process.exit(2);
  }
  const dir = argv[dirFlag + 1];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.excalidraw'))
    .sort();
  for (const f of files) {
    const scene = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const svg = sceneToSvg(scene);
    const target = join(dir, f.replace(/\.excalidraw$/, '.svg'));
    writeFileSync(target, svg, 'utf8');
    console.log(`svg   ${target.split('/').pop()}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2));
}
