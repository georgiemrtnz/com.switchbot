'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { cloudPowerSuspect, PlugMiniLocalFallback, SCAN_INTERVAL_MS } = require('../lib/plug-mini-local-fallback');

test('flags the stuck cloud zero pattern only', () =>
{
	assert.equal(cloudPowerSuspect({ power: 'on', weight: 0, voltage: 0, electricCurrent: 0 }), true);
	assert.equal(cloudPowerSuspect({ power: 'on' }), true);
	assert.equal(cloudPowerSuspect(null), true);
	assert.equal(cloudPowerSuspect({ power: 'on', weight: 0, voltage: 121.5 }), false);
	assert.equal(cloudPowerSuspect({ power: 'on', weight: 3.4, voltage: 122 }), false);
	assert.equal(cloudPowerSuspect({ power: 'off', weight: 0, voltage: 0 }), false);
});

test('converts a matched frame to watts and rate-limits scans', async () =>
{
	let t = 1_000_000;
	const calls = [];
	const fb = new PlugMiniLocalFallback({
		address: '58E6C5865376',
		now: () => t,
		readLocal: async (a) => { calls.push(a); return { status: 'matched', powerRaw: 34, relayOn: true }; },
	});
	assert.deepEqual(await fb.read(), { watts: 3.4, relayOn: true });
	assert.equal(await fb.read(), null);
	assert.deepEqual(calls, ['58e6c5865376']);
	t += SCAN_INTERVAL_MS;
	assert.equal((await fb.read()).watts, 3.4);
	assert.equal(calls.length, 2);
});

test('busy, no-match, and errors yield no reading', async () =>
{
	for (const result of [{ status: 'busy' }, { status: 'no_match' }, Promise.reject(new Error('x'))])
	{
		const fb = new PlugMiniLocalFallback({ address: '58e6c5865376', readLocal: async () => result });
		assert.equal(await fb.read(), null);
	}
	const bad = new PlugMiniLocalFallback({ address: 'nope', readLocal: async () => assert.fail() });
	assert.equal(await bad.read(), null);
});

test('concurrent reads share one scan', async () =>
{
	let n = 0;
	let release;
	const fb = new PlugMiniLocalFallback({
		address: '58e6c5865376',
		readLocal: () => { n++; return new Promise((r) => { release = () => r({ status: 'matched', powerRaw: 10 }); }); },
	});
	const a = fb.read();
	const b = fb.read();
	release();
	assert.deepEqual(await a, await b);
	assert.equal(n, 1);
});
