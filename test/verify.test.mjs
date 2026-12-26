// End-to-end tests for `flarenet verify`. They run the built CLI against the
// fixtures in test/fixtures and lock the JSON contract the FlareNet server reads.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'dist', 'bin', 'index.mjs');

// Runs `flarenet verify <fixture> --json` and returns the exit code and parsed result.
function verify(fixture) {
    const dir = path.join(root, 'test', 'fixtures', fixture);
    const run = spawnSync(process.execPath, [cli, 'verify', dir, '--json'], { encoding: 'utf8' });
    assert.equal(run.error, undefined, `verify ${fixture} failed to spawn`);
    return { code: run.status, result: JSON.parse(run.stdout) };
}

test('missing flarenet.json fails as no-config', () => {
    const { code, result } = verify('no-config');
    assert.equal(code, 1);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'no-config');
    assert.deepEqual(result.flarenetJson, { exists: false, valid: false });
    assert.equal(result.scan, null);
});

test('unparseable flarenet.json fails as invalid-config', () => {
    const { code, result } = verify('bad-json');
    assert.equal(code, 1);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-config');
    assert.deepEqual(result.flarenetJson, { exists: true, valid: false });
    assert.equal(result.scan, null);
});

test('valid config with open blockers fails as not-ready', () => {
    const { code, result } = verify('not-ready');
    assert.equal(code, 1);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'not-ready');
    assert.deepEqual(result.flarenetJson, { exists: true, valid: true });
    assert.notEqual(result.scan, null);
});

test('valid config with a clean scan passes', () => {
    const { code, result } = verify('ready');
    assert.equal(code, 0);
    assert.equal(result.ok, true);
    assert.equal(result.reason, null);
    assert.deepEqual(result.flarenetJson, { exists: true, valid: true });
    assert.notEqual(result.scan, null);
});
