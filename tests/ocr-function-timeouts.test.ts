import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Vercel stops a function hard at maxDuration and the browser just sees a 504.
// The OCR routes have their own overall Gemini timeout that returns a clear error,
// so that timeout must fire with room to spare before Vercel's limit.
// 60s is the highest limit every Vercel plan allows, so it is safe to deploy anywhere.

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const functionKeys = Object.keys(config.functions);
const MIN_HEADROOM_MS = 5000;
const SAFE_PLAN_LIMIT_S = 60;

function overallTimeoutMs(file: string): number {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const match = source.match(/rejectTimeout\(new Error\([^)]*\)\),\s*(\d+)\)/);
  assert.ok(match, `${file} should keep an overall Gemini timeout`);
  return Number(match[1]);
}

for (const file of ['api/ocr.ts', 'api/scan-invoice.ts']) {
  test(`${file} gives up before Vercel stops the function`, () => {
    const entry = config.functions[file];
    assert.ok(entry, `vercel.json should set maxDuration for ${file}`);
    assert.ok(
      functionKeys.indexOf(file) < functionKeys.indexOf('api/**/*.ts'),
      `${file} should be listed before the api/**/*.ts catch-all`,
    );
    assert.ok(entry.maxDuration <= SAFE_PLAN_LIMIT_S, `${file} maxDuration should stay within every plan's limit`);
    assert.ok(
      entry.maxDuration * 1000 - overallTimeoutMs(file) >= MIN_HEADROOM_MS,
      `${file} internal timeout should end at least ${MIN_HEADROOM_MS}ms before maxDuration`,
    );
    assert.equal(entry.includeFiles, config.functions['api/**/*.ts'].includeFiles, `${file} should bundle the same files`);
  });
}
