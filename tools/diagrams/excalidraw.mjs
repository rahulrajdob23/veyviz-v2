/**
 * Excalidraw scene builder.
 *
 * Emits `.excalidraw` files (the same format the Excalidraw MCP server and
 * excalidraw.com produce) from a declarative spec, so architecture diagrams are
 * generated, reviewable in git, and regenerable rather than hand-drawn once.
 *
 * Open a result with: excalidraw.com -> File -> Open, or the VS Code
 * "Excalidraw Editor" extension, or the excalidraw MCP server in .mcp.json.
 *
 * ---------------------------------------------------------------------------
 * API (stable - diagram specs under ./specs depend on exactly this surface)
 * ---------------------------------------------------------------------------
 *
 *   const d = new Diagram({ title, subtitle });
 *
 *   d.band({ x, y, w, h, label, kind })          background section, drawn first
 *   d.node({ id, x, y, w?, h?, label, sub?, kind?, shape?, mono? })
 *   d.arrow({ from, to, label?, kind?, dashed?, via?, fromSide?, toSide?,
 *             startArrow?, bidirectional? })
 *   d.freeArrow({ points, label?, kind?, dashed? })   unbound polyline arrow
 *   d.note({ x, y, w, text, kind? })              text card, no border
 *   d.text({ x, y, text, size?, kind?, bold?, w? })
 *   d.legend({ x, y, items: [[kind, 'meaning'], ...] })
 *   d.write(absolutePath)
 *
 * `from`/`to` accept a node id, or 'nodeId:side' where side is n|s|e|w to pin
 * the anchor. `via` is an array of [x, y] absolute waypoints for orthogonal
 * routing. Coordinates are absolute canvas units; y grows downward.
 *
 * KINDS drive the palette and carry meaning in every diagram in this set:
 *   platform  violet  new build - the platform control plane
 *   authority blue    existing service acting as an authority
 *   consumer  teal    existing service that consumes the tenant catalog
 *   external  orange  outside our trust boundary (customer, vendor, device)
 *   data      grey    datastore
 *   gap       red     does not exist today / defect to fix
 *   ok        green   verified working today
 *   human     yellow  human action or decision
 *   neutral   dark    labels, structure
 */

import { writeFileSync } from 'node:fs';

const PALETTE = {
  platform: { stroke: '#6741d9', bg: '#d0bfff' },
  authority: { stroke: '#1971c2', bg: '#a5d8ff' },
  consumer: { stroke: '#0c8599', bg: '#99e9f2' },
  external: { stroke: '#e8590c', bg: '#ffd8a8' },
  data: { stroke: '#495057', bg: '#e9ecef' },
  gap: { stroke: '#e03131', bg: '#ffc9c9' },
  ok: { stroke: '#2f9e44', bg: '#b2f2bb' },
  human: { stroke: '#f08c00', bg: '#ffec99' },
  neutral: { stroke: '#1e1e1e', bg: 'transparent' },
};

const BAND_BG = {
  platform: '#f3f0ff',
  authority: '#e7f5ff',
  consumer: '#e3fafc',
  external: '#fff4e6',
  data: '#f1f3f5',
  gap: '#fff5f5',
  ok: '#ebfbee',
  human: '#fff9db',
  neutral: '#f8f9fa',
};

const FONT_HAND = 1;
const FONT_SANS = 2;
const FONT_CODE = 3;

const NODE_W = 250;
const NODE_H = 92;

/** Deterministic per-id pseudo-random, so regenerating produces a stable file. */
function hashSeed(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h % 2147483647);
}

const CHAR_WIDE = new Set(['m', 'w', 'M', 'W', '—', '@']);
const CHAR_NARROW = new Set(['i', 'l', 'j', 't', 'f', 'r', 'I', '.', ',', "'", '|', '!', ':', ';', ' ']);

function charWidth(ch, size, font) {
  // Monospace advances every glyph equally and is markedly wider than the
  // proportional heuristic below. Measuring code text with the sans table
  // under-counts by roughly 15% - exactly enough to push a label past its box.
  if (font === FONT_CODE) return size * 0.61;
  if (CHAR_WIDE.has(ch)) return size * 0.86;
  if (CHAR_NARROW.has(ch)) return size * 0.31;
  if (ch >= 'A' && ch <= 'Z') return size * 0.64;
  if (ch >= '0' && ch <= '9') return size * 0.56;
  return size * 0.53;
}

function measure(line, size, font = FONT_SANS) {
  let total = 0;
  for (const ch of line) total += charWidth(ch, size, font);
  return total;
}

function wrap(text, maxWidth, size, font = FONT_SANS) {
  const out = [];
  for (const paragraph of String(text).split('\n')) {
    if (paragraph === '') {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(' ')) {
      // A single token wider than the box (SCREAMING_SNAKE env var names, mostly)
      // can never fit by word wrapping, and would silently render past the border.
      // Break it across lines instead of overflowing.
      let rest = word;
      while (measure(rest, size, font) > maxWidth) {
        let cut = rest.length;
        while (cut > 1 && measure(rest.slice(0, cut), size, font) > maxWidth) cut -= 1;
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      if (rest === '') continue;
      const candidate = line ? `${line} ${rest}` : rest;
      if (measure(candidate, size, font) <= maxWidth || line === '') {
        line = candidate;
      } else {
        out.push(line);
        line = rest;
      }
    }
    out.push(line);
  }
  return out;
}

const LINE_HEIGHT = 1.25;

/**
 * Point at half the total length of a polyline - where an arrow label belongs -
 * plus the unit normal of the segment it lands on, so the label can sit beside
 * the stroke instead of on top of it.
 */
function pathMidpoint(points) {
  const segments = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    segments.push(length);
    total += length;
  }
  let remaining = total / 2;
  for (let i = 0; i < segments.length; i += 1) {
    if (remaining <= segments[i]) {
      const t = segments[i] === 0 ? 0 : remaining / segments[i];
      const dx = points[i + 1][0] - points[i][0];
      const dy = points[i + 1][1] - points[i][1];
      const length = segments[i] || 1;
      // Horizontal-ish strokes take the label above; vertical-ish take it to the right.
      const normal =
        Math.abs(dx) >= Math.abs(dy) ? [0, -1] : [Math.sign(dx || 1) === 0 ? 1 : 1, 0];
      void length;
      return {
        point: [points[i][0] + dx * t, points[i][1] + dy * t],
        normal,
      };
    }
    remaining -= segments[i];
  }
  return { point: points[points.length - 1], normal: [0, -1] };
}

export class Diagram {
  constructor({ title, subtitle, background = '#ffffff' } = {}) {
    this.elements = [];
    this.nodes = new Map();
    this.background = background;
    this.counter = 0;
    this.bands = [];
    this.deferred = [];
    this.arrowLabels = [];
    // Headings and band labels an arrow label must also keep clear of.
    this.freeTexts = [];
    this.pendingNudges = [];
    // Stack the subtitle under the measured title rather than at a fixed offset:
    // a title long enough to wrap would otherwise be drawn through its subtitle.
    let headerBottom = 46;
    if (title) {
      const heading = this.text({ x: 60, y: 46, text: title, size: 34, bold: true, w: 2000 });
      headerBottom = heading.y + heading.height + 12;
    }
    if (subtitle) {
      this.text({ x: 60, y: headerBottom, text: subtitle, size: 17, kind: 'muted', w: 1900 });
    }
  }

  nextId(prefix) {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
  }

  base(id, type, x, y, w, h, extra = {}) {
    const seed = hashSeed(id);
    return {
      id,
      type,
      x,
      y,
      width: w,
      height: h,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: 'transparent',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed,
      version: 1,
      versionNonce: seed,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      customData: undefined,
      ...extra,
    };
  }

  /** Bound label centred inside a container element, or on an explicit point. */
  attachLabel(
    container,
    text,
    { size = 16, color = '#1e1e1e', font = FONT_SANS, pad = 16, at = null, maxWidth: capWidth = null, normal = null } = {},
  ) {
    const id = this.nextId('t');
    const maxWidth = capWidth ?? container.width - pad * 2;
    const lines = wrap(text, maxWidth, size, font);
    const width = Math.min(maxWidth, Math.max(...lines.map((l) => measure(l, size, font)), 1));
    const height = lines.length * size * LINE_HEIGHT;
    const shiftX = normal ? normal[0] * (width / 2 + 8) : 0;
    const shiftY = normal ? normal[1] * (height / 2 + 7) : 0;
    const originX = at ? at[0] + shiftX - width / 2 : container.x + (container.width - width) / 2;
    const originY = at ? at[1] + shiftY - height / 2 : container.y + (container.height - height) / 2;
    const el = this.base(id, 'text', originX, originY, width, height, {
      strokeColor: color,
      text: lines.join('\n'),
      originalText: text,
      fontSize: size,
      fontFamily: font,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: container.id,
      lineHeight: LINE_HEIGHT,
      autoResize: false,
    });
    container.boundElements = [...(container.boundElements ?? []), { id, type: 'text' }];
    this.elements.push(el);
    return el;
  }

  band({ x, y, w, h, label, kind = 'neutral' }) {
    const id = this.nextId('band');
    const rect = this.base(id, 'rectangle', x, y, w, h, {
      strokeColor: PALETTE[kind]?.stroke ?? '#adb5bd',
      backgroundColor: BAND_BG[kind] ?? '#f8f9fa',
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'dashed',
      roundness: { type: 3 },
      opacity: 100,
      customData: { role: 'band' },
    });
    this.bands.push(rect);
    if (label) {
      // Drawn now rather than deferred so arrow labels placed later can see the
      // heading and route around it. Ordering still puts bands behind everything
      // because scene() sorts the backdrops first.
      this.text({ x: x + 18, y: y + 12, text: label, size: 17, bold: true, kind, w: w - 36 });
    }
    return rect;
  }

  node({ id, x, y, w = NODE_W, h = NODE_H, label, sub, kind = 'authority', shape = 'rectangle', mono = false }) {
    const key = id ?? this.nextId('n');
    const pal = PALETTE[kind] ?? PALETTE.authority;
    const el = this.base(key, shape, x, y, w, h, {
      strokeColor: pal.stroke,
      backgroundColor: pal.bg,
      fillStyle: 'solid',
      strokeWidth: 2,
      roundness: shape === 'rectangle' ? { type: 3 } : null,
      customData: { role: 'node' },
    });
    this.elements.push(el);
    this.nodes.set(key, el);

    const full = sub ? `${label}\n${sub}` : label;
    if (sub) {
      // Two-tier label: title line at 16, detail lines at 13, packed manually so
      // the detail reads as secondary rather than as more title.
      const titleFont = mono ? FONT_CODE : FONT_SANS;
      const titleLines = wrap(label, w - 26, 16, titleFont);
      const subLines = wrap(sub, w - 26, 13, FONT_CODE);
      const totalH = titleLines.length * 16 * LINE_HEIGHT + subLines.length * 13 * LINE_HEIGHT + 4;
      let cursor = y + (h - totalH) / 2;
      const tw = Math.min(w - 26, Math.max(...titleLines.map((l) => measure(l, 16, titleFont)), 1));
      this.elements.push(
        this.base(this.nextId('t'), 'text', x + (w - tw) / 2, cursor, tw, titleLines.length * 16 * LINE_HEIGHT, {
          strokeColor: '#1e1e1e',
          text: titleLines.join('\n'),
          originalText: label,
          fontSize: 16,
          fontFamily: mono ? FONT_CODE : FONT_SANS,
          textAlign: 'center',
          verticalAlign: 'top',
          containerId: null,
          lineHeight: LINE_HEIGHT,
          autoResize: false,
        }),
      );
      cursor += titleLines.length * 16 * LINE_HEIGHT + 4;
      const sw = Math.min(w - 26, Math.max(...subLines.map((l) => measure(l, 13, FONT_CODE)), 1));
      this.elements.push(
        this.base(this.nextId('t'), 'text', x + (w - sw) / 2, cursor, sw, subLines.length * 13 * LINE_HEIGHT, {
          strokeColor: pal.stroke,
          text: subLines.join('\n'),
          originalText: sub,
          fontSize: 13,
          fontFamily: FONT_CODE,
          textAlign: 'center',
          verticalAlign: 'top',
          containerId: null,
          lineHeight: LINE_HEIGHT,
          autoResize: false,
        }),
      );
    } else {
      this.attachLabel(el, full, { size: 16, font: mono ? FONT_CODE : FONT_SANS });
    }
    return el;
  }

  /**
   * Things a floating label must not be drawn on top of: every box, and every
   * arrow label already placed. Two labels landing on the same channel are just
   * as unreadable as a label on a box.
   */
  obstacles() {
    return [
      ...this.elements.filter((el) => ['node', 'note', 'legend'].includes(el.customData?.role)),
      ...this.arrowLabels,
      ...this.freeTexts,
    ];
  }

  /**
   * Slide an arrow label along its normal until it clears every box.
   *
   * Two adjacent nodes leave only a narrow gap, and a label centred on the
   * stroke is almost always wider than that gap - so it lands on the boxes and
   * becomes unreadable. Offsetting by a fixed amount is not enough either,
   * because the boxes extend well above the line. Push until it is actually
   * clear, trying both sides and keeping the smaller displacement.
   */
  nudgeClear(el, normal) {
    const boxes = this.obstacles()
      .filter((o) => o !== el)
      .map((o) => [o.x, o.y, o.x + o.width, o.y + o.height]);
    const hits = (x, y) =>
      boxes.some(([x1, y1, x2, y2]) => x < x2 - 1 && x + el.width > x1 + 1 && y < y2 - 1 && y + el.height > y1 + 1);
    if (!hits(el.x, el.y)) return;
    const STEP = 8;
    const LIMIT = 30;
    // A label on a vertical stroke running through a narrow channel can only
    // slide sideways into the boxes on either side. Give it the other axis as an
    // escape - moving along the stroke usually finds the gap between two rows.
    const perpendicular = [-normal[1], normal[0]];
    const directions = [normal, [-normal[0], -normal[1]], perpendicular, [-perpendicular[0], -perpendicular[1]]];
    for (let i = 1; i <= LIMIT; i += 1) {
      for (const [dx, dy] of directions) {
        const x = el.x + dx * STEP * i;
        const y = el.y + dy * STEP * i;
        if (!hits(x, y)) {
          el.x = x;
          el.y = y;
          return;
        }
      }
    }
  }

  resolve(ref) {
    const [id, side] = String(ref).split(':');
    const el = this.nodes.get(id);
    if (!el) throw new Error(`unknown node "${id}"`);
    return { el, side };
  }

  static anchor(el, side, toward) {
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    if (side === 'n') return [cx, el.y];
    if (side === 's') return [cx, el.y + el.height];
    if (side === 'e') return [el.x + el.width, cy];
    if (side === 'w') return [el.x, cy];
    // No explicit side: intersect centre->toward with the rectangle border.
    const dx = toward[0] - cx;
    const dy = toward[1] - cy;
    if (dx === 0 && dy === 0) return [cx, cy];
    const sx = dx === 0 ? Infinity : el.width / 2 / Math.abs(dx);
    const sy = dy === 0 ? Infinity : el.height / 2 / Math.abs(dy);
    const s = Math.min(sx, sy);
    return [cx + dx * s, cy + dy * s];
  }

  arrow({ from, to, label, kind = 'neutral', dashed = false, via = [], fromSide, toSide, startArrow = false, bidirectional = false }) {
    const src = this.resolve(from);
    const dst = this.resolve(to);
    const sSide = fromSide ?? src.side;
    const tSide = toSide ?? dst.side;
    const dstCentre = [dst.el.x + dst.el.width / 2, dst.el.y + dst.el.height / 2];
    const srcCentre = [src.el.x + src.el.width / 2, src.el.y + src.el.height / 2];
    const start = Diagram.anchor(src.el, sSide, via[0] ?? dstCentre);
    const end = Diagram.anchor(dst.el, tSide, via[via.length - 1] ?? srcCentre);
    const abs = [start, ...via, end];
    const id = this.nextId('a');
    const pal = PALETTE[kind] ?? PALETTE.neutral;
    const points = abs.map(([px, py]) => [px - abs[0][0], py - abs[0][1]]);
    const xs = abs.map((p) => p[0]);
    const ys = abs.map((p) => p[1]);
    const el = this.base(id, 'arrow', abs[0][0], abs[0][1], Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), {
      strokeColor: kind === 'neutral' ? '#495057' : pal.stroke,
      backgroundColor: 'transparent',
      strokeWidth: 2,
      strokeStyle: dashed ? 'dashed' : 'solid',
      roundness: via.length ? { type: 2 } : null,
      points,
      lastCommittedPoint: null,
      startBinding: { elementId: src.el.id, focus: 0, gap: 4 },
      endBinding: { elementId: dst.el.id, focus: 0, gap: 4 },
      startArrowhead: startArrow || bidirectional ? 'arrow' : null,
      endArrowhead: 'arrow',
      elbowed: false,
    });
    src.el.boundElements = [...(src.el.boundElements ?? []), { id, type: 'arrow' }];
    dst.el.boundElements = [...(dst.el.boundElements ?? []), { id, type: 'arrow' }];
    this.elements.push(el);
    if (label) {
      const anchor = pathMidpoint(abs);
      const text = this.attachLabel(el, label, {
        size: 13,
        color: pal.stroke === '#1e1e1e' ? '#495057' : pal.stroke,
        at: anchor.point,
        normal: anchor.normal,
        maxWidth: 200,
      });
      // Resolved in scene(), not here: a note or node declared later in the spec
      // would not exist yet, and the label would happily be parked on top of it.
      this.pendingNudges.push([text, anchor.normal]);
      this.arrowLabels.push(text);
    }
    return el;
  }

  freeArrow({ points, label, kind = 'neutral', dashed = false, endArrow = true }) {
    const id = this.nextId('a');
    const pal = PALETTE[kind] ?? PALETTE.neutral;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const el = this.base(id, 'arrow', points[0][0], points[0][1], Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), {
      strokeColor: kind === 'neutral' ? '#495057' : pal.stroke,
      strokeWidth: 2,
      strokeStyle: dashed ? 'dashed' : 'solid',
      roundness: { type: 2 },
      points: points.map(([px, py]) => [px - points[0][0], py - points[0][1]]),
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: endArrow ? 'arrow' : null,
      elbowed: false,
    });
    this.elements.push(el);
    if (label) {
      const anchor = pathMidpoint(points);
      const text = this.attachLabel(el, label, {
        size: 13,
        color: pal.stroke,
        at: anchor.point,
        normal: anchor.normal,
        maxWidth: 200,
      });
      // Resolved in scene(), not here: a note or node declared later in the spec
      // would not exist yet, and the label would happily be parked on top of it.
      this.pendingNudges.push([text, anchor.normal]);
      this.arrowLabels.push(text);
    }
    return el;
  }

  text({ x, y, text, size = 16, kind = 'neutral', bold = false, w = 900, font }) {
    const color = kind === 'muted' ? '#868e96' : (PALETTE[kind]?.stroke ?? '#1e1e1e');
    const resolvedFont = font ?? (bold ? FONT_HAND : FONT_SANS);
    const lines = wrap(text, w, size, resolvedFont);
    const id = this.nextId('t');
    const width = Math.min(w, Math.max(...lines.map((l) => measure(l, size, resolvedFont)), 1));
    const el = this.base(id, 'text', x, y, width, lines.length * size * LINE_HEIGHT, {
      strokeColor: color,
      text: lines.join('\n'),
      originalText: text,
      fontSize: size,
      fontFamily: resolvedFont,
      textAlign: 'left',
      verticalAlign: 'top',
      containerId: null,
      lineHeight: LINE_HEIGHT,
      autoResize: false,
    });
    this.elements.push(el);
    this.freeTexts.push(el);
    return el;
  }

  note({ x, y, w, text, kind = 'neutral', size = 14 }) {
    const lines = wrap(text, w - 28, size);
    const h = lines.length * size * LINE_HEIGHT + 24;
    const id = this.nextId('note');
    const pal = PALETTE[kind] ?? PALETTE.neutral;
    const rect = this.base(id, 'rectangle', x, y, w, h, {
      strokeColor: pal.stroke,
      backgroundColor: kind === 'neutral' ? '#f8f9fa' : BAND_BG[kind],
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roundness: { type: 3 },
      customData: { role: 'note' },
    });
    this.elements.push(rect);
    this.attachLabel(rect, text, { size, color: pal.stroke === '#1e1e1e' ? '#343a40' : pal.stroke, pad: 14 });
    return rect;
  }

  legend({ x, y, items, title = 'Legend' }) {
    const w = 320;
    // Rows are measured, not assumed: a wrapped two-line entry on a fixed 30px
    // pitch is drawn straight through the row beneath it.
    const rowHeights = items.map(([, meaning]) => {
      const lines = wrap(meaning, w - 70, 14, FONT_SANS).length;
      return Math.max(30, lines * 14 * LINE_HEIGHT + 10);
    });
    const h = rowHeights.reduce((sum, each) => sum + each, 0) + 54;
    const box = this.base(this.nextId('legend'), 'rectangle', x, y, w, h, {
      strokeColor: '#adb5bd',
      backgroundColor: '#ffffff',
      fillStyle: 'solid',
      strokeWidth: 1,
      roundness: { type: 3 },
      customData: { role: 'legend' },
    });
    this.elements.push(box);
    this.text({ x: x + 16, y: y + 14, text: title, size: 15, bold: true });
    let cursor = y + 48;
    items.forEach(([kind, meaning], i) => {
      const cy = cursor;
      cursor += rowHeights[i];
      const pal = PALETTE[kind] ?? PALETTE.neutral;
      const sw = this.base(this.nextId('sw'), 'rectangle', x + 16, cy, 26, 18, {
        strokeColor: pal.stroke,
        backgroundColor: pal.bg,
        fillStyle: 'solid',
        strokeWidth: 2,
        roundness: { type: 3 },
        customData: { role: 'swatch', kind },
      });
      this.elements.push(sw);
      this.text({ x: x + 52, y: cy + 1, text: meaning, size: 14, w: w - 70 });
    });
    return box;
  }

  /** Numbered step badge, for process-flow diagrams. */
  step({ x, y, n, kind = 'platform', r = 30 }) {
    const pal = PALETTE[kind] ?? PALETTE.platform;
    const el = this.base(this.nextId('step'), 'ellipse', x, y, r, r, {
      strokeColor: pal.stroke,
      backgroundColor: pal.bg,
      fillStyle: 'solid',
      strokeWidth: 2,
      // A step badge is meant to sit on the corner of the node it numbers, so it
      // is exempt from the overlap audit rather than a violation of it.
      customData: { role: 'badge' },
    });
    this.elements.push(el);
    this.attachLabel(el, String(n), { size: 15, pad: 2 });
    return el;
  }

  scene() {
    for (const fn of this.deferred) fn();
    this.deferred = [];
    for (const [text, normal] of this.pendingNudges) this.nudgeClear(text, normal);
    this.pendingNudges = [];
    // Bands are backdrops: they must sort behind everything drawn on top.
    const ordered = [...this.bands, ...this.elements.filter((el) => !this.bands.includes(el))];
    return {
      type: 'excalidraw',
      version: 2,
      source: 'veyviz:tools/diagrams',
      elements: ordered.map((el, i) => ({ ...el, index: `a${String(i).padStart(5, '0')}` })),
      appState: { gridSize: null, viewBackgroundColor: this.background },
      files: {},
    };
  }

  write(path) {
    writeFileSync(path, `${JSON.stringify(this.scene(), null, 2)}\n`, 'utf8');
    return path;
  }
}

export const KINDS = Object.keys(PALETTE);
export { NODE_W, NODE_H };
