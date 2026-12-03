'use strict';

function plugMiniAdvertisement(advertisement, address)
{
	const raw = advertisement?.manufacturerData;
	const bytes = (Buffer.isBuffer(raw) || raw instanceof Uint8Array || Array.isArray(raw))
		? Buffer.from(raw)
		: raw?.type === 'Buffer' && Array.isArray(raw.data) ? Buffer.from(raw.data) : null;
	if (!bytes || bytes.length < 14 || bytes.readUInt16LE(0) !== 0x0969
		|| bytes.subarray(2, 8).toString('hex') !== address)
	{
		return null;
	}
	return {
		powerRaw: bytes.readUInt16BE(12) & 0x7fff,
		relayOn: Boolean(bytes[9] & 0x80),
		overloaded: Boolean(bytes[12] & 0x80),
	};
}

function installedPlugAddress(drivers, deviceId)
{
	const address = typeof deviceId === 'string' ? deviceId.toLowerCase() : '';
	if (!/^[0-9a-f]{12}$/.test(address)) return null;
	return Object.values(drivers.getDriver('plug_hub').getDevices())
		.some((device) => String(device.getData()?.id).toLowerCase() === address) ? address : null;
}

async function observePlugMini(ble, address)
{
	if (typeof ble?.discover !== 'function') return { status: 'unsupported' };
	try
	{
		const advertisements = await ble.discover([], 4000);
		if (!Array.isArray(advertisements)) return { status: 'scan_failed' };
		for (const advertisement of advertisements)
		{
			const frame = plugMiniAdvertisement(advertisement, address);
			if (frame) return { status: 'matched', observedAt: new Date().toISOString(), ...frame };
		}
		return { status: 'no_match' };
	}
	catch
	{
		return { status: 'scan_failed' };
	}
}

module.exports = { installedPlugAddress, observePlugMini };
