/* jslint node: true */

'use strict';

const HubDevice = require('../hub_device');
const { formatReportTime } = require('../../lib/report-display');
const { cloudPowerSuspect, PlugMiniLocalFallback } = require('../../lib/plug-mini-local-fallback');
const { PlugReportRefresh } = require('../../lib/plug-report-refresh');

class PlugHubDevice extends HubDevice
{

	/**
	 * onInit is called when the device is initialized.
	 */
	async onInit()
	{
		await super.onInit();
		if (!this.hasCapability('plug_last_polled'))
		{
			await this.addCapability('plug_last_polled');
		}
		const previousReport = this.getCapabilityValue('plug_last_polled');
		if (typeof previousReport === 'string' && /^\d{4}-/.test(previousReport))
		{
			await this.setCapabilityValue('plug_last_polled', formatReportTime(previousReport, this.homey));
		}

		this.registerCapabilityListener('onoff', this.onCapabilityOnOff.bind(this));

		// try
		// {
		// 	await this.getHubDeviceValues();
		// }
		// catch (err)
		// {
		// 	this.setUnavailable(err.message);
		// }

		const dd = this.getData();
		if (/Plug Mini/i.test(dd.type || '') && typeof this.homey.app.getDetectedBLEDevices === 'function')
		{
			this.localPower = new PlugMiniLocalFallback({
				address: dd.id,
				readLocal: (address) => this.homey.app.getDetectedBLEDevices(undefined, address),
			});
		}
		if (/Plug Mini/i.test(dd.type || ''))
		{
			this.reportRefresh = new PlugReportRefresh();
		}
		this.homey.app.registerHomeyWebhook(dd.id).catch(this.error);

		this.log('PlugHubDevice has been initialized');
	}

	/**
	 * onAdded is called when the user adds the device, called just after pairing.
	 */
	async onAdded()
	{
		this.log('PlugHubDevice has been added');
	}

	/**
	 * onRenamed is called when the user updates the device's name.
	 * This method can be used this to synchronise the name to the device.
	 * @param {string} name The new name
	 */
	async onRenamed(name)
	{
		this.log('PlugHubDevice was renamed');
	}

	async onSettings({ oldSettings, newSettings, changedKeys })
	{
		// Called when settings changed
	}

	// this method is called when the Homey device has requested a position change ( 0 to 1)
	async onCapabilityOnOff(value, opts)
	{
		if (value)
		{
			return this._operatePlug('turnOn');
		}

		return this._operatePlug('turnOff');
	}

	async _operatePlug(command)
	{
		const data = {
			command,
			parameter: 'default',
			commandType: 'command',
		};

		return super.setDeviceData(data);
	}

	async getHubDeviceValues()
	{
		try
		{
			const data = await this._getHubDeviceValues();
			if (data)
			{
				this.setAvailable();
				this.homey.app.updateLog(`Plug Hub got: ${this.homey.app.varToString(data)}`, 3, 'hub');
				if (this.reportRefresh?.shouldRefresh(data, this.getCapabilityValue('onoff')))
				{
					// Re-read onoff right before sending so a concurrent user "off" is never undone.
					if (this.getCapabilityValue('onoff') === true)
					{
						this.homey.app.updateLog(`Plug ${this.getName()} meter report unchanged for 2h; requesting a fresh report`, 1, 'hub');
						this._operatePlug('turnOn').catch(this.error);
					}
				}
				const hasStatus = data.power === 'on' || data.power === 'off'
					|| Number.isFinite(data.electricCurrent) || Number.isFinite(data.voltage)
					|| Number.isFinite(data.weight);
				if (hasStatus)
				{
					await this.setCapabilityValue('plug_last_polled', formatReportTime(Date.now(), this.homey));
				}

				if (data.power)
				{
					this.setCapabilityValue('onoff', data.power === 'on').catch(this.error);
				}
				const useLocal = this.localPower && cloudPowerSuspect(data);
				if (useLocal)
				{
					// Cloud is returning the stuck zero pattern; don't record it as real readings.
					await this.applyLocalPower(data.weight);
				}
				else if (data.electricCurrent !== undefined)
				{
					// SwitchBot reports electricCurrent in milliAmps (per the Plug Mini (US)
					// API docs) but Homey's measure_current capability expects Amps.
					this.setCapabilityValue('measure_current', data.electricCurrent / 1000).catch(this.error);
					this.setCapabilityValue('measure_voltage', data.voltage).catch(this.error);
				}

				// 'weight' is the instantaneous power draw in Watts. Only the metering plugs
				// (Plug Mini US/JP) report it, so the capability is added on demand and the
				// plain Plug is left alone. Homey Energy derives cumulative kWh from this.
				if (!useLocal && typeof data.weight === 'number')
				{
					if (!this.hasCapability('measure_power'))
					{
						await this.addCapability('measure_power').catch(this.error);
					}
					this.setCapabilityValue('measure_power', data.weight).catch(this.error);
				}
			}
			this.unsetWarning().catch(this.error);
		}
		catch (err)
		{
			this.homey.app.updateLog(`Plug getHubDeviceValues: ${this.homey.app.varToString(err.message)}`, 0, 'hub');
			this.setWarning(err.message).catch(this.error);
			if (this.localPower) await this.applyLocalPower();
		}
	}

	async applyLocalPower(cloudWeight)
	{
		const local = await this.localPower.read();
		if (!local)
		{
			// Local frames expire: after 15 minutes without one, report the cloud value again.
			if (Date.now() - (this.localPowerAt || 0) > 15 * 60 * 1000 && typeof cloudWeight === 'number'
				&& this.hasCapability('measure_power'))
			{
				await this.setCapabilityValue('measure_power', cloudWeight).catch(this.error);
			}
			return false;
		}
		this.localPowerAt = Date.now();
		if (!this.hasCapability('measure_power'))
		{
			await this.addCapability('measure_power').catch(this.error);
		}
		await this.setCapabilityValue('measure_power', local.watts).catch(this.error);
		this.homey.app.updateLog(`Plug ${this.getName()} local BLE power ${local.watts} W (cloud reading stale)`, 2, 'hub');
		return true;
	}

	async pollHubDeviceValues()
	{
		// The webhook is only triggerd for the door contact so we need polling for the motion and bright state
		await this.getHubDeviceValues();
		return true;
	}

	async processWebhookMessage(message)
	{
		try
		{
			const dd = this.getData();
			if (dd.id === message.context.deviceMac)
			{
				// message is for this device
				const data = message.context;
				if (data.powerState)
				{
					this.setCapabilityValue('onoff', data.powerState === 'ON').catch(this.error);
				}
			}
		}
		catch (err)
		{
			this.homey.app.updateLog(`processWebhookMessage error ${err.message}`, 0, 'hub');
		}
	}

}

module.exports = PlugHubDevice;
