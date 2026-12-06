import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Vercel ships the server's .ts files to each function only through
// "includeFiles" in vercel.json. A runtime import of a file that is not listed
// there crashes the whole function on start (FUNCTION_INVOCATION_FAILED, HTTP
// 500 for every action). Release 9.47 did this with utils/orderPricing.ts and
// broke /api/admin/workspace (catalogue CSV preview, HACCP, Menu, Stock...).

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));

function patterns(spec: string): RegExp[] {
  return spec.replace(/^\{|\}$/g, '').split(',').map(p => p.trim()).filter(Boolean).map(p =>
    new RegExp('^' + p.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0001/g, '(?:.*/)?').replace(/\u0000/g, '.*') + '$'));
}

// Static, value (non type-only) relative imports and re-exports, and dynamic
// import() calls (but not `import('x').Type` type queries).
function runtimeImports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const found: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)([^'"]*?)\s*from\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]|(?<![\w.])import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)(?!\s*\.)/g;
  for (const m of source.matchAll(re)) found.push(m[2] || m[3] || m[4]);
  return found.map(spec => resolve(dirname(file), spec));
}

function apiFiles(dir = join(root, 'api')): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? apiFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

test('every file an API function loads at runtime is shipped with it', () => {
  const entries = Object.entries(config.functions as Record<string, { includeFiles?: string }>);
  const missing: string[] = [];
  for (const entry of apiFiles()) {
    const rel = relative(root, entry);
    const fn = entries.find(([key]) => key === rel) || entries.find(([key]) => patterns(key)[0].test(rel));
    assert.ok(fn?.[1].includeFiles, `${rel} needs includeFiles in vercel.json`);
    // Vercel rejects the whole deployment when includeFiles is over 256 characters.
    assert.ok(fn[1].includeFiles.length <= 256, `includeFiles for ${fn[0]} is over Vercel's 256-character limit`);
    const allowed = patterns(fn[1].includeFiles);
    const seen = new Set<string>(), queue = [entry];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      assert.ok(existsSync(file), `${relative(root, file)} is imported but does not exist`);
      const path = relative(root, file);
      if (file !== entry && !allowed.some(p => p.test(path))) missing.push(`${rel} -> ${path}`);
      if (file.endsWith('.ts')) queue.push(...runtimeImports(file));
    }
  }
  assert.deepEqual([...new Set(missing)], [], 'Add these files to includeFiles in vercel.json');
});
