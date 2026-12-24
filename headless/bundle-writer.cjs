'use strict';
/** What the MK1 and MK2 exporters share: the checks on the output folder and the writing of `animbundle/1` picture bundles. */
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { encodePng } = require('./mk1-bridge.cjs');

const TOOL = 'mk-dos-archive';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function checkOutput(out, game, replace) {
  const target = path.resolve(out), inGame = path.relative(path.resolve(game), target);
  if (!inGame.startsWith('..') && !path.isAbsolute(inGame)) throw new Error('--out must not be inside the game folder');
  for (let dir = target; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) throw new Error(`--out is inside the Git checkout ${dir}; extracted art must stay out of Git`);
    if (path.dirname(dir) === dir) break;
  }
  if (fs.existsSync(target) && fs.readdirSync(target).length) {
    let ours = false;
    try { ours = JSON.parse(fs.readFileSync(path.join(target, 'export_summary.json'), 'utf8')).tool === TOOL; } catch { /* not ours */ }
    if (!replace || !ours) throw new Error(`${target} is not empty${ours ? '; pass --replace to rebuild it' : ' and was not written by this command'}`);
  }
  return target;
}

function commitOf() {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }     // not a checkout
}

/** Empties the output folder and marks it as ours, so --replace works after a failed run. Returns the folder for the bundles. */
function startOutput(target) {
  if (fs.existsSync(target)) for (const name of ['bundles', 'export_summary.json', 'COVERAGE.md']) fs.rmSync(path.join(target, name), { recursive: true, force: true });
  const bundles = path.join(target, 'bundles');
  fs.mkdirSync(bundles, { recursive: true });
  fs.writeFileSync(path.join(target, 'export_summary.json'), JSON.stringify({ tool: TOOL, complete: false }));
  return bundles;
}

/**
 * Returns `writeBundle` and the list of `sequences` it fills. `images` of a bundle are RGBA frames of one size. `prefix` starts
 * every id, `origin` gives the source block and `hz` the ticks per second.
 */
function pictureWriter({ bundles, prefix, origin, hz, wanted = () => true }) {
  const titles = new Map(), sequences = [], folders = new Set();
  const writeBundle = b => {
    if (folders.has(b.folder)) throw new Error(`two bundles want the folder ${b.folder}`);
    folders.add(b.folder);
    if (!wanted(b.entry)) return;
    const n = (titles.get(b.entry + b.title) ?? 0) + 1;
    titles.set(b.entry + b.title, n);
    const title = n > 1 ? `${b.title} (${n})` : b.title, dir = path.join(bundles, b.folder), written = new Map();
    fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
    const frames = b.images.map((rgba, i) => {
      const png = encodePng(b.width, b.height, rgba), digest = sha(png);
      if (!written.has(digest)) { written.set(digest, `frames/${String(written.size).padStart(4, '0')}.png`); fs.writeFileSync(path.join(dir, written.get(digest)), png); }
      return { file: written.get(digest), sha256: digest, ticks: b.ticks[i] ?? b.ticks, anchor: b.anchor };
    });
    if (b.scene) {
      fs.mkdirSync(path.join(dir, 'scene', 'data'), { recursive: true });
      for (const [name, data] of b.scene.files) fs.writeFileSync(path.join(dir, 'scene', name), data);
      fs.writeFileSync(path.join(dir, 'scene', 'scene.json'), JSON.stringify(b.scene.scene, null, 1));
    }
    const loop = b.loop ?? { enabled: false, verified: false, start: 0 }, weak = Object.entries(b.status).filter(([k, v]) => v !== 'proven' && k !== 'name').map(([k, v]) => `${k} ${v}`);
    fs.writeFileSync(path.join(dir, 'bundle.json'), JSON.stringify({
      schema: 'animbundle/1', id: `${prefix}:${b.folder.replace(/\./g, ':')}`, name: `${b.object} - ${title}`, label: 'decoded', note: b.note,
      source: origin({ catalog_entry: b.entry, ...b.source }),
      canvas: { width: b.width, height: b.height, transparency: 'alpha', palette: `${b.palettes.join(' + ')}, baked` },
      timebase: { hz_num: hz, hz_den: 1, unit: `${hz} Hz game timer tick` }, frames,
      playback: { direction: 'forward', loop: { enabled: loop.enabled, verified: loop.verified, start_frame: loop.start, end_frame: frames.length - 1 }, phase_ticks: 0, flip_x: false },
      extra: { split: { title: weak.length ? `${title} (${weak.join(', ')})` : title, kind: loop.enabled ? 'loop' : frames.length === 1 ? 'still' : 'one-shot' }, status: b.status, ...b.extra },
    }, null, 2));
    sequences.push({ folder: b.folder, kind: b.kind, object: b.object, title, frames: frames.length, distinct_pictures: written.size, status: b.status, ticks: b.ticks, joined_parts: b.extra.parts?.length ?? 1, wait_read: !!b.status.timing && !/not traced|is a guess|most common wait|reuse the last/.test(b.extra.timing?.basis ?? '') && b.kind !== 'pictures' });
  };
  return { writeBundle, sequences };
}
module.exports = { TOOL, sha, slug, checkOutput, commitOf, startOutput, pictureWriter };
