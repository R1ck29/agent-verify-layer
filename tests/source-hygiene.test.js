'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('../vendor/acorn.cjs');
const { ROOT } = require('./helpers');

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(js|cjs|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

// An empty `catch` hides failures; the review fix "a failed snapshot became a normal tree" (CHANGELOG 0.2.0)
// was exactly that. Swallowing is allowed only when the block says why it is safe.
function silentCatches(file) {
  const comments = [];
  const ast = acorn.parse(fs.readFileSync(file, 'utf8'), {
    ecmaVersion: 'latest', sourceType: file.endsWith('.mjs') ? 'module' : 'script', allowHashBang: true, locations: true,
    onComment: (block, text, start, end) => comments.push({ start, end }),
  });
  const found = [];
  (function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CatchClause' && node.body.body.length === 0
        && !comments.some((c) => c.start > node.body.start && c.end < node.body.end)) {
      found.push(`${path.relative(ROOT, file)}:${node.loc.start.line}`);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value.type === 'string') walk(value);
    }
  })(ast);
  return found;
}

test('no silent catch in scripts/: an empty catch block must say why the error is safe to ignore', () => {
  const found = sourceFiles(path.join(ROOT, 'scripts')).flatMap(silentCatches);
  assert.deepEqual(found, [], `empty catch without a reason comment: handle the error (report it, return unknown/skipped) or write why ignoring it is safe inside the block`);
});

test('the silent-catch check recognises an empty catch', () => {
  const tmp = path.join(require('node:os').tmpdir(), `vl-silent-${process.pid}.js`);
  fs.writeFileSync(tmp, 'try { x(); } catch (e) {}\ntry { x(); } catch { /* reason */ }\n');
  try {
    assert.equal(silentCatches(tmp).length, 1);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});
