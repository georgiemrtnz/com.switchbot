'use strict';

// A powered Plug Mini always measures mains voltage, so a cloud report of 0 W together with
// 0 V (or no numbers at all) is the stale/stuck provider pattern rather than a real idle load.
function cloudPowerSuspect(data)
{
	if (!data) return true;
	if (data.power === 'off') return false;
	if (typeof data.weight !== 'number') return true;
	return data.weight === 0 && !(data.voltage > 0);
}

const SCAN_INTERVAL_MS = 5 * 60 * 1000;

class PlugMiniLocalFallback
{
	constructor({ address, readLocal, now = Date.now })
	{
		this.address = String(address || '').toLowerCase();
		this.readLocal = readLocal;
		this.now = now;
		this.lastAttempt = 0;
		this.inFlight = null;
	}

	// Resolves to local watts, or null when no fresh local frame could be read now.
	async read()
	{
		if (!/^[0-9a-f]{12}$/.test(this.address)) return null;
		if (this.inFlight) return this.inFlight;
		if (this.now() - this.lastAttempt < SCAN_INTERVAL_MS) return null;
		this.lastAttempt = this.now();
		this.inFlight = (async () =>
		{
			try
			{
				const frame = await this.readLocal(this.address);
				if (frame?.status !== 'matched' || !Number.isFinite(frame.powerRaw)) return null;
				return { watts: frame.powerRaw / 10, relayOn: frame.relayOn };
			}
			catch
			{
				return null;
			}
			finally
			{
				this.inFlight = null;
			}
		})();
		return this.inFlight;
	}
}

module.exports = { cloudPowerSuspect, PlugMiniLocalFallback, SCAN_INTERVAL_MS };
