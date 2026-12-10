// token-radar-01 entry: a pre-token launch radar driven entirely by the sealed snapshot.
//
// Node 22, standard library only. Reads /input/snapshot.json, writes /output/board.json,
// /output/data.js (the data the static dashboard reads), copies dashboard/ and screenshots/,
// then writes /output/dossier.json with the kit's buildDossier. For local runs:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// Nothing here names a protocol: the watchlist is covered by slug from the snapshot, the
// candidate set, the value curve, the odds fit and every farm step are derived from its fields.
// Revision: value terms are admitted by held-out gates, and the farm share is pro-rata
// to the deposit rather than a fixed basis point of implied value.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((value) => value.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);

// Fail locally rather than submit a board the sealed gate would refuse.
const issue = boardIssue(board, radar, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the board would be refused: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyDirectory(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** The page must render with no network: no URL may name an attribute, style or import. */
function assertOfflinePage(directory: string): void {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (!statSync(path).isFile()) continue;
    if (/https?:\/\//.test(readFileSync(path, 'utf8'))) {
      process.stderr.write(`token radar: ${name} names a network address; the dashboard must render offline\n`);
      process.exit(1);
    }
  }
}

const pageFiles = copyDirectory(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDirectory(join(here, 'screenshots'), join(out, 'screenshots'));
if (pageFiles.length === 0 || shots.length < 3) {
  process.stderr.write(`token radar: dashboard has ${pageFiles.length} files and screenshots has ${shots.length}; need a page and three images\n`);
  process.exit(1);
}
assertOfflinePage(join(out, 'dashboard'));

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(
  `radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlisted, ` +
    `${radar.rows.length} ranked, ${radar.ledger.length} in the ledger, ${String(radar.meta.farm_now)} farm-now\n` +
    `radar: value terms kept by held-out gates: ${String(radar.meta.value_active)}, ` +
    `${String(radar.meta.bootstrap_samples)} bootstrap refits, odds AUC ${String(radar.meta.odds_auc)}\n` +
    `radar: wrote board.json, data.js, dashboard/ (${pageFiles.length}), screenshots/ (${shots.length}), dossier.json\n`,
);
