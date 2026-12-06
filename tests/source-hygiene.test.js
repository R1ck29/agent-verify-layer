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
    onComment: (block, text, start, end) => comments.push({ start, end, text: text.trim() }),
  });
  const found = [];
  (function walk(node) {
    if (!node || typeof node.type !== 'string') return;
    const reasoned = (c) => c.start > node.body.start && c.end < node.body.end && c.text.length >= 8 && !/^(todo|fixme|ignore|noop)\b/i.test(c.text);
    if (node.type === 'CatchClause' && node.body.body.every((s) => s.type === 'EmptyStatement') && !comments.some(reasoned)) {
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
  // lines 1-3 are silent, 4-5 are fine
  const tmp = path.join(require('node:os').tmpdir(), `vl-silent-${process.pid}.js`);
  fs.writeFileSync(tmp, [
    'try { x(); } catch (e) {}',
    'try { x(); } catch {;}',
    'try { x(); } catch { /* TODO */ }',
    'try { x(); } catch { /* the file may already be gone */ }',
    'try { x(); } catch (e) { log(e); }',
  ].join('\n') + '\n');
  try {
    assert.deepEqual(silentCatches(tmp).map((l) => l.split(':').pop()), ['1', '2', '3']);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});
