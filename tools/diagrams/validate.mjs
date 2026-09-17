/**
 * Structural validator for generated .excalidraw scenes.
 *
 * Excalidraw silently drops or repairs a malformed scene rather than refusing
 * it, so a file that "opens" is not proof it is correct - a dangling binding
 * shows up as an arrow that detaches the first time someone moves a box. This
 * checks the invariants the app assumes.
 *
 * Usage: node tools/diagrams/validate.mjs <file.excalidraw> [...]
 *        node tools/diagrams/validate.mjs --dir docs/.../diagrams
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const NUMERIC = ['x', 'y', 'width', 'height', 'angle', 'opacity', 'strokeWidth'];

export function validateScene(scene, label) {
  const issues = [];
  const fail = (msg) => issues.push(`${label}: ${msg}`);

  if (scene?.type !== 'excalidraw') fail(`type is "${scene?.type}", expected "excalidraw"`);
  if (scene?.version !== 2) fail(`version is ${scene?.version}, expected 2`);
  if (!Array.isArray(scene?.elements)) {
    fail('elements is not an array');
    return issues;
  }
  if (typeof scene.appState !== 'object' || scene.appState === null) fail('appState missing');
  if (typeof scene.files !== 'object' || scene.files === null) fail('files missing');

  const byId = new Map();
  for (const el of scene.elements) {
    if (!el.id) fail('element with no id');
    if (byId.has(el.id)) fail(`duplicate element id "${el.id}"`);
    byId.set(el.id, el);
  }

  let previousIndex = '';
  for (const el of scene.elements) {
    const where = `${el.type}#${el.id}`;
    for (const key of NUMERIC) {
      const value = el[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail(`${where}.${key} is not a finite number (${value})`);
      }
    }
    if (typeof el.index !== 'string' || el.index <= previousIndex) {
      fail(`${where}.index "${el.index}" does not increase from "${previousIndex}"`);
    }
    previousIndex = el.index;

    if (el.isDeleted !== false) fail(`${where} is flagged deleted`);
    if (!Array.isArray(el.groupIds)) fail(`${where}.groupIds missing`);

    if (el.type === 'text') {
      if (typeof el.text !== 'string' || el.text.length === 0) fail(`${where} has empty text`);
      if (typeof el.fontSize !== 'number') fail(`${where}.fontSize missing`);
      if (typeof el.fontFamily !== 'number') fail(`${where}.fontFamily missing`);
      if (typeof el.originalText !== 'string') fail(`${where}.originalText missing`);
      if (el.containerId !== null) {
        const container = byId.get(el.containerId);
        if (!container) {
          fail(`${where}.containerId "${el.containerId}" does not resolve`);
        } else if (!(container.boundElements ?? []).some((b) => b.id === el.id && b.type === 'text')) {
          fail(`${where} claims container "${el.containerId}" but that element does not bind it back`);
        }
      }
    }

    if (el.type === 'arrow' || el.type === 'line') {
      if (!Array.isArray(el.points) || el.points.length < 2) {
        fail(`${where} has ${el.points?.length ?? 0} points, needs >= 2`);
      } else {
        for (const p of el.points) {
          if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => Number.isFinite(n))) {
            fail(`${where} has a malformed point ${JSON.stringify(p)}`);
          }
        }
        const [fx, fy] = el.points[0];
        if (fx !== 0 || fy !== 0) fail(`${where} first point must be [0,0], got [${fx},${fy}]`);
      }
      for (const side of ['startBinding', 'endBinding']) {
        const binding = el[side];
        if (binding === null || binding === undefined) continue;
        const target = byId.get(binding.elementId);
        if (!target) {
          fail(`${where}.${side} points at missing element "${binding.elementId}"`);
        } else if (!(target.boundElements ?? []).some((b) => b.id === el.id && b.type === 'arrow')) {
          fail(`${where}.${side} target "${binding.elementId}" does not bind the arrow back`);
        }
        if (typeof binding.focus !== 'number' || typeof binding.gap !== 'number') {
          fail(`${where}.${side} missing focus/gap`);
        }
      }
    }

    for (const bound of el.boundElements ?? []) {
      const target = byId.get(bound.id);
      if (!target) {
        fail(`${where}.boundElements references missing element "${bound.id}"`);
        continue;
      }
      if (bound.type === 'text' && target.containerId !== el.id) {
        fail(`${where} binds text "${bound.id}" but that text points at "${target.containerId}"`);
      }
      if (bound.type === 'arrow' && target.startBinding?.elementId !== el.id && target.endBinding?.elementId !== el.id) {
        fail(`${where} binds arrow "${bound.id}" but that arrow is bound to neither end`);
      }
    }
  }

  const texts = scene.elements.filter((el) => el.type === 'text');
  const overflow = texts.filter((el) => {
    if (el.containerId === null) return false;
    const container = byId.get(el.containerId);
    return container && container.type !== 'arrow' && el.height > container.height + 1;
  });
  for (const el of overflow) fail(`text#${el.id} is taller than its container - label will clip`);

  return issues;
}

const rectOf = (el) => ({ x1: el.x, y1: el.y, x2: el.x + el.width, y2: el.y + el.height });
const overlaps = (a, b, tol = 0) =>
  a.x1 < b.x2 - tol && a.x2 > b.x1 + tol && a.y1 < b.y2 - tol && a.y2 > b.y1 + tol;
const contains = (outer, inner, tol = 2) =>
  inner.x1 >= outer.x1 - tol && inner.x2 <= outer.x2 + tol && inner.y1 >= outer.y1 - tol && inner.y2 <= outer.y2 + tol;
const inside = (px, py, r, inset = 3) =>
  px > r.x1 + inset && px < r.x2 - inset && py > r.y1 + inset && py < r.y2 - inset;

/**
 * Layout audit. Structural validity says the file will open; this says it will
 * be readable. Overlapping boxes and arrows drawn straight through unrelated
 * nodes are the two failures that make a generated diagram useless.
 */
export function auditGeometry(scene, label, { maxWidth = 2600, maxHeight = 2100 } = {}) {
  const issues = [];
  const fail = (msg) => issues.push(`${label}: ${msg}`);
  const els = scene.elements.filter((el) => !el.isDeleted);
  const role = (el) => el.customData?.role ?? null;
  const solids = els.filter((el) => ['node', 'note', 'legend'].includes(role(el)));
  const nodes = els.filter((el) => role(el) === 'node');
  const bands = els.filter((el) => role(el) === 'band');

  const nameOf = (el) => `${role(el)}#${el.id}`;

  for (let i = 0; i < solids.length; i += 1) {
    for (let j = i + 1; j < solids.length; j += 1) {
      if (overlaps(rectOf(solids[i]), rectOf(solids[j]), 1)) {
        fail(`${nameOf(solids[i])} overlaps ${nameOf(solids[j])}`);
      }
    }
  }

  for (const node of nodes) {
    for (const band of bands) {
      const nr = rectOf(node);
      const br = rectOf(band);
      if (overlaps(nr, br) && !contains(br, nr)) {
        fail(`${nameOf(node)} straddles the edge of band#${band.id}`);
      }
    }
  }

  for (const arrow of els.filter((el) => el.type === 'arrow')) {
    const skip = new Set([arrow.startBinding?.elementId, arrow.endBinding?.elementId]);
    const pts = arrow.points.map(([px, py]) => [arrow.x + px, arrow.y + py]);
    const hit = new Set();
    for (let s = 1; s < pts.length; s += 1) {
      const [ax, ay] = pts[s - 1];
      const [bx, by] = pts[s];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 8));
      for (let k = 0; k <= steps; k += 1) {
        const px = ax + ((bx - ax) * k) / steps;
        const py = ay + ((by - ay) * k) / steps;
        for (const node of nodes) {
          if (skip.has(node.id) || hit.has(node.id)) continue;
          if (inside(px, py, rectOf(node))) {
            hit.add(node.id);
            fail(`arrow#${arrow.id} passes through ${nameOf(node)}, which is neither end`);
          }
        }
      }
    }
  }

  const arrowIds = new Set(els.filter((el) => el.type === 'arrow').map((el) => el.id));
  for (const text of els.filter((el) => el.type === 'text')) {
    const onArrow = arrowIds.has(text.containerId);
    if (text.containerId !== null && !onArrow) continue;
    const tr = rectOf(text);
    const excerpt = String(text.text).split('\n')[0].slice(0, 34);
    for (const solid of onArrow ? [...nodes, ...solids] : nodes) {
      const sr = rectOf(solid);
      if (!overlaps(tr, sr, 1)) continue;
      if (onArrow) {
        // An arrow label printed over a box is unreadable, and it is the single
        // most common way a tight process chain goes wrong.
        fail(`arrow label "${excerpt}" is drawn over ${nameOf(solid)}`);
        break;
      }
      if (!contains(sr, tr)) {
        fail(`text "${excerpt}" spills outside ${nameOf(solid)}`);
        break;
      }
    }
  }

  const labels = els.filter((el) => el.type === 'text' && arrowIds.has(el.containerId));
  for (let i = 0; i < labels.length; i += 1) {
    for (let j = i + 1; j < labels.length; j += 1) {
      if (overlaps(rectOf(labels[i]), rectOf(labels[j]), 1)) {
        const a = String(labels[i].text).split('\n')[0].slice(0, 22);
        const b = String(labels[j].text).split('\n')[0].slice(0, 22);
        fail(`arrow labels "${a}" and "${b}" are drawn on top of each other`);
      }
    }
  }

  // A colour on the canvas with no legend row is an unexplained claim: the reader
  // cannot tell whether a box means "build this" or "already works".
  const swatches = new Set(els.filter((el) => role(el) === 'swatch').map((el) => el.backgroundColor));
  if (swatches.size > 0) {
    const unexplained = new Set(
      nodes.map((el) => el.backgroundColor).filter((colour) => colour !== 'transparent' && !swatches.has(colour)),
    );
    for (const colour of unexplained) {
      const example = nodes.find((el) => el.backgroundColor === colour);
      fail(`node fill ${colour} (e.g. ${nameOf(example)}) has no legend row`);
    }
  }

  const xs = els.flatMap((el) => (el.type === 'arrow' ? el.points.map(([p]) => el.x + p) : [el.x, el.x + el.width]));
  const ys = els.flatMap((el) => (el.type === 'arrow' ? el.points.map(([, p]) => el.y + p) : [el.y, el.y + el.height]));
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  if (w > maxWidth) fail(`canvas is ${Math.round(w)}px wide, over the ${maxWidth}px budget`);
  if (h > maxHeight) fail(`canvas is ${Math.round(h)}px tall, over the ${maxHeight}px budget`);

  return issues;
}

export function validateFile(path) {
  let scene;
  try {
    scene = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return [`${path}: not valid JSON - ${error.message}`];
  }
  return validateScene(scene, path.split('/').pop());
}

function main(argv) {
  const withGeometry = argv.includes('--geometry');
  const rest = argv.filter((a) => a !== '--geometry');
  let files = [];
  if (rest[0] === '--dir') {
    files = readdirSync(rest[1])
      .filter((name) => name.endsWith('.excalidraw'))
      .sort()
      .map((name) => join(rest[1], name));
  } else {
    files = rest;
  }
  if (files.length === 0) {
    console.error('no .excalidraw files given');
    process.exit(2);
  }
  let failed = 0;
  for (const file of files) {
    const name = file.split('/').pop();
    const issues = validateFile(file);
    const scene = JSON.parse(readFileSync(file, 'utf8'));
    if (withGeometry && issues.length === 0) {
      issues.push(...auditGeometry(scene, name));
    }
    if (issues.length === 0) {
      console.log(`PASS  ${name}  (${scene.elements.length} elements)`);
    } else {
      failed += 1;
      console.log(`FAIL  ${name}  (${scene.elements.length} elements, ${issues.length} issues)`);
      for (const issue of issues) console.log(`        ${issue}`);
    }
  }
  console.log(`\n${files.length - failed}/${files.length} scenes valid`);
  process.exit(failed === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2));
}
