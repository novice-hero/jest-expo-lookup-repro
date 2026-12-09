// Compares jest-expo 58.0.16 as published with the same version plus patches/jest-expo+58.0.16.patch.
// For each variant: one warm-up run, three timed --runInBand runs, then one counting run.
// The counting run wraps the function that does the lookup work and records each call. It does not change results.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

const RUNS = 3;
const PATCH = 'patches/jest-expo+58.0.16.patch';
const SETUP = 'node_modules/jest-expo/src/preset/setup.js';
const LOG = `${process.cwd()}/.lookups.jsonl`;
const jest = ['node_modules/jest/bin/jest.js', '--runInBand', '--silent'];

const isPatched = () => readFileSync(SETUP, 'utf8').includes('lookupCache');

function setPatched(on) {
  if (on === isPatched()) return;
  execFileSync('patch', on ? ['-p1', '-s', '-i', PATCH] : ['-p1', '-R', '-s', '-i', PATCH]);
  if (on !== isPatched()) throw new Error('could not switch the patch');
}

function runJest() {
  const started = performance.now();
  const result = spawnSync('node', jest, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`jest failed:\n${result.stderr}`);
  return (performance.now() - started) / 1000;
}

// The function that walks the stack is attemptLookup as published and attemptLookupUncached with the patch.
function count() {
  const original = readFileSync(SETUP, 'utf8');
  const worker = isPatched() ? 'attemptLookupUncached' : 'attemptLookup';
  const head = `function ${worker}(moduleName) {`;
  const counted = `${original.replace(head, `function __${worker}(moduleName) {`)}
const __fileId = Math.random().toString(36).slice(2);
function ${worker}(moduleName) {
  let reads = 0;
  let bytes = 0;
  const readFileSync = fs.readFileSync;
  fs.readFileSync = function (...args) {
    const text = readFileSync.apply(this, args);
    reads++;
    bytes += text.length;
    return text;
  };
  try {
    return __${worker}(moduleName);
  } finally {
    fs.readFileSync = readFileSync;
    require('fs').appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ file: __fileId, name: moduleName, reads, bytes }) + '\\n');
  }
}
`;
  rmSync(LOG, { force: true });
  writeFileSync(SETUP, counted);
  try {
    runJest();
  } finally {
    writeFileSync(SETUP, original);
  }
  const rows = readFileSync(LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  rmSync(LOG);
  const names = {};
  for (const row of rows) names[row.name] = (names[row.name] ?? 0) + 1;
  return {
    files: new Set(rows.map(row => row.file)).size,
    walks: rows.length,
    reads: rows.reduce((sum, row) => sum + row.reads, 0),
    mb: rows.reduce((sum, row) => sum + row.bytes, 0) / 1e6,
    names,
  };
}

const results = {};
try {
  for (const [label, on] of [['published', false], ['patched', true]]) {
    setPatched(on);
    runJest();
    const times = Array.from({ length: RUNS }, () => runJest());
    results[label] = { times, ...count() };
    console.error(`${label}: done`);
  }
} finally {
  setPatched(false);
}

const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
console.log('| jest-expo 58.0.16 | wall time, median of 3 (s) | stack walks in attemptLookup | files read by attemptLookup | MB read |');
console.log('| --- | --- | --- | --- | --- |');
for (const [label, r] of Object.entries(results)) {
  console.log(`| ${label} | ${median(r.times).toFixed(2)} (${r.times.map(t => t.toFixed(2)).join(', ')}) | ${r.walks} | ${r.reads} | ${r.mb.toFixed(1)} |`);
}
console.log(`\nTest files: ${results.published.files}. Stack walks by module name:`);
for (const [name, n] of Object.entries(results.published.names).sort((a, b) => b[1] - a[1])) {
  console.log(`- ${name}: ${n} published, ${results.patched.names[name] ?? 0} patched`);
}
