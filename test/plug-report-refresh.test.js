'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { PlugReportRefresh, STALE_AFTER_MS } = require('../lib/plug-report-refresh');

const H = 60 * 60 * 1000;

test('refreshes an on plug whose report marker is unchanged for 2h, then rate-limits', () =>
{
	let t = 0;
	const r = new PlugReportRefresh({ now: () => t });
	const d = { power: 'on', electricityOfDay: 688 };
	assert.equal(r.shouldRefresh(d, true), false);
	t = STALE_AFTER_MS - 1;
	assert.equal(r.shouldRefresh(d, true), false);
	t = STALE_AFTER_MS;
	assert.equal(r.shouldRefresh(d, true), true);
	t += H;
	assert.equal(r.shouldRefresh(d, true), false);
	t += H;
	assert.equal(r.shouldRefresh(d, true), true);
});

test('a changing marker resets staleness', () =>
{
	let t = 0;
	const r = new PlugReportRefresh({ now: () => t });
	r.shouldRefresh({ power: 'on', electricityOfDay: 1 }, true);
	t = 3 * H;
	assert.equal(r.shouldRefresh({ power: 'on', electricityOfDay: 2 }, true), false);
	t = 4 * H;
	assert.equal(r.shouldRefresh({ power: 'on', electricityOfDay: 2 }, true), false);
});

test('never refreshes a plug that is off, unknown, or without a marker', () =>
{
	let t = 0;
	const r = new PlugReportRefresh({ now: () => t });
	r.shouldRefresh({ power: 'off', electricityOfDay: 5 }, false);
	t = 5 * H;
	assert.equal(r.shouldRefresh({ power: 'off', electricityOfDay: 5 }, true), false);
	assert.equal(r.shouldRefresh({ power: 'on', electricityOfDay: 5 }, false), false);
	assert.equal(r.shouldRefresh({ power: 'on', electricityOfDay: 5 }, null), false);
	assert.equal(r.shouldRefresh({ power: 'on' }, true), false);
});
