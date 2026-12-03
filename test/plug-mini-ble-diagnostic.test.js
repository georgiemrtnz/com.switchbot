'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const { getDetectedBLEDevices } = require('../api');
const { observePlugMini } = require('../lib/plug-mini-ble-diagnostic');

const load = Module._load;
Module._load = function mockHomey(request, parent, isMain)
{
	if (request === 'homey-oauth2app') return { OAuth2App: class {}, OAuth2Client: class {}, OAuth2Device: class {}, OAuth2Driver: class {}, OAuth2Token: class {}, OAuth2Error: class extends Error {} };
	if (request === 'homey') return { App: class {}, Device: class {}, Driver: class {} };
	return load.call(this, request, parent, isMain);
};
const App = require('../app');
Module._load = load;

const target = '001122334455';
const other = '001122334466';

function packet(id, magnitude)
{
	return { manufacturerData: Buffer.from('6909' + id + '01800000' + magnitude.toString(16).padStart(4, '0'), 'hex') };
}

function fixture()
{
	const discoveries = [];
	const normalResults = [{ model: 'T' }];
	const app = Object.assign(Object.create(App.prototype), {
		isBLEInitialising: () => false,
		whenInitialBLEDiscoveryComplete: async () => {},
		Delay: async () => {},
		updateLog: () => {},
		detectedBLEDevicesCache: normalResults,
		bleAdvertisementSubscriptions: new Map(),
		bleAdvertisementSubscriptionPending: new Map(),
		runDetectedBLEDevicesScan: async () => normalResults,
	});
	const homey = {
		app,
		ble: {
			async discover(filter, duration)
			{
				discoveries.push([filter, duration]);
				return [packet(other, 250), packet(target, 0)];
			},
		},
		drivers: {
			getDriver(id)
			{
				assert.equal(id, 'plug_hub');
				return { getDevices: () => [{ getData: () => ({ id: target.toUpperCase() }) }] };
			},
		},
	};
	app.homey = homey;
	return { discoveries, homey, normalResults };
}

test('existing plug diagnostics return matching zero without affecting normal discovery', async () =>
{
	const { discoveries, homey, normalResults } = fixture();
	const result = await getDetectedBLEDevices({ homey, query: { plugDeviceId: target } });
	assert.equal(result.status, 'matched');
	assert.equal(result.powerRaw, 0);
	assert.equal(result.relayOn, true);
	assert.equal(result.overloaded, false);
	assert.ok(Number.isFinite(Date.parse(result.observedAt)));
	assert.deepEqual(discoveries, [[[], 4000]]);
	assert.deepEqual(await getDetectedBLEDevices({ homey, query: {} }), { initialising: false, devices: normalResults });
	assert.equal(homey.app.detectedBLEDevicesCache, normalResults);
	assert.equal(homey.app.bleBusy, false);
});

test('unrelated identities, invalid device IDs and existing monitors do not start a scan', async () =>
{
	const { discoveries, homey } = fixture();
	assert.deepEqual(await getDetectedBLEDevices({ homey, query: { plugDeviceId: other } }), { status: 'unknown_plug' });
	assert.deepEqual(await getDetectedBLEDevices({ homey, query: { plugDeviceId: 'invalid' } }), { status: 'unknown_plug' });
	homey.app.bleAdvertisementSubscriptions.set(target, {});
	assert.deepEqual(await getDetectedBLEDevices({ homey, query: { plugDeviceId: target } }), { status: 'busy' });
	assert.deepEqual(discoveries, []);
});

test('unrelated, wrong-company and truncated frames cannot confirm reception', async () =>
{
	const wrongCompany = packet(target, 34);
	wrongCompany.manufacturerData[0] = 0;
	const ble = {
		discover: async () => [packet(other, 6), wrongCompany, { manufacturerData: packet(target, 34).manufacturerData.subarray(0, 13) }],
	};
	assert.deepEqual(await observePlugMini(ble, target), { status: 'no_match' });
	assert.deepEqual(await observePlugMini({ discover: async () => { throw new Error('radio fault'); } }, target), { status: 'scan_failed' });
});

test('ordinary discovery and a diagnostic cannot overlap after the settling delay', async () =>
{
	const { homey, normalResults } = fixture();
	const enter = [];
	homey.app.Delay = async () => new Promise((resolve) => enter.push(resolve));
	let releaseDiagnostic;
	const inDiscovery = new Promise((resolve) =>
	{
		homey.ble.discover = async () =>
		{
			resolve();
			await new Promise((release) => { releaseDiagnostic = release; });
			return [packet(target, 34)];
		};
	});
	homey.app.runDetectedBLEDevicesScan = async () => assert.fail('Second operation must not claim the radio');
	const probe = getDetectedBLEDevices({ homey, query: { plugDeviceId: target } });
	const normal = getDetectedBLEDevices({ homey, query: {} });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(enter.length, 2);
	enter[0]();
	await inDiscovery;
	enter[1]();
	assert.deepEqual(await normal, { initialising: false, devices: normalResults });
	assert.equal(homey.app.bleBusy, true);
	releaseDiagnostic();
	assert.equal((await probe).powerRaw, 34);
	assert.equal(homey.app.bleBusy, false);
});
