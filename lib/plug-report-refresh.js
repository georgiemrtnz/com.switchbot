'use strict';

// Plug Mini (US) only pushes a new meter report to the SwitchBot cloud occasionally, and the
// cloud keeps serving the last one. electricityOfDay carries the UTC minute of that report, so a
// value that never changes means the watts/volts are old. An idempotent turnOn makes the plug
// send a fresh report without changing its state.
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
const MIN_REFRESH_INTERVAL_MS = 2 * 60 * 60 * 1000;

class PlugReportRefresh
{
	constructor({ now = Date.now } = {})
	{
		this.now = now;
		this.marker = undefined;
		this.markerSince = 0;
		this.lastRefresh = 0;
	}

	// Returns true when the caller should send an idempotent turnOn now.
	shouldRefresh(data, homeyOn)
	{
		const now = this.now();
		const marker = data?.electricityOfDay;
		if (!Number.isFinite(marker)) return false;
		if (marker !== this.marker)
		{
			this.marker = marker;
			this.markerSince = now;
			return false;
		}
		if (data.power !== 'on' || homeyOn !== true) return false;
		if (now - this.markerSince < STALE_AFTER_MS) return false;
		if (now - this.lastRefresh < MIN_REFRESH_INTERVAL_MS) return false;
		this.lastRefresh = now;
		return true;
	}
}

module.exports = { PlugReportRefresh, STALE_AFTER_MS, MIN_REFRESH_INTERVAL_MS };
