import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

test('Vercel-style cold start does not require an ES module from CommonJS', () => {
  const source = `
    import {createRequire} from 'node:module';
    const {default: handler} = await import('./api/arena.mjs');
    const {PmAmmClient} = createRequire(import.meta.url)('@pm-amm/sdk');
    if (typeof handler !== 'function' || typeof PmAmmClient?.readOnly !== 'function') process.exit(2);
  `;
  assert.doesNotThrow(() => execFileSync(process.execPath, [
    '--no-require-module', '--input-type=module', '-e', source,
  ], {cwd: new URL('../', import.meta.url), stdio: 'pipe'}));
});
