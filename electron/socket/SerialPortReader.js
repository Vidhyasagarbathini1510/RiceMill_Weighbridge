'use strict';

const { EventEmitter } = require('events');
const { SerialPort } = require('serialport');

class SerialPortReader extends EventEmitter {
  constructor(comPort = 'COM7', baudRate = 9600, protocol = 'Generic') {
    super();
    this.comPort = comPort;
    this.baudRate = Number(baudRate) || 9600;
    this.protocol = protocol;
    this.lastEmitted = null;
    this.port = null;
    this.isReading = false;
    this.isConnecting = false;
    this.reconnectTimer = null;
    // Watchdog for a port that is still "open" but has gone quiet. A stalled
    // USB/serial adapter emits neither 'error' nor 'close', so without this the
    // reader waits forever and every weight label stays stuck on its last
    // reading until the app is restarted.
    this.staleTimer = null;
    this.staleTimeoutMs = 15000;
  }

  start() {
    if (this.isReading) return;
    this.isReading = true;
    console.log(`[SerialPort] Starting serial port reader on ${this.comPort} (${this.baudRate} baud)...`);
    this._connect();
  }

  stop(cb) {
    this.isReading = false;
    this.isConnecting = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._clearStaleTimer();
    this._closePort(() => {
      console.log('[SerialPort] Stopped serial port reader.');
      if (cb) cb();
    });
  }

  _clearStaleTimer() {
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }

  // Restarted on every byte received. If it ever fires, the port is open but
  // the indicator has stopped streaming, so reopen it. Deliberately silent —
  // no 'Offline' is emitted, because a clean reopen should not make the
  // operator's screen flash a disconnect.
  _armStaleTimer() {
    if (!this.isReading) return;
    this._clearStaleTimer();
    this.staleTimer = setTimeout(() => {
      this.staleTimer = null;
      if (!this.isReading) return;
      console.warn(`[SerialPort] No data on ${this.comPort} for ${this.staleTimeoutMs}ms — reopening port.`);
      this._connect();
    }, this.staleTimeoutMs);
  }

  _closePort(cb) {
    const currentPort = this.port;
    this.port = null;

    if (!currentPort) {
      if (cb) cb();
      return;
    }

    try {
      currentPort.removeAllListeners();
      if (currentPort.isOpen) {
        currentPort.close((err) => {
          if (err) {
            console.error('[SerialPort] Error closing port:', err.message);
          }
          // Windows OS release delay before attempting new connection
          setTimeout(() => {
            if (cb) cb();
          }, 300);
        });
      } else {
        setTimeout(() => {
          if (cb) cb();
        }, 100);
      }
    } catch (err) {
      console.error('[SerialPort] Exception closing port:', err);
      if (cb) cb();
    }
  }

  _connect() {
    if (!this.isReading || this.isConnecting) return;
    this.isConnecting = true;

    this._clearStaleTimer();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this._closePort(() => {
      if (!this.isReading) {
        this.isConnecting = false;
        return;
      }

      try {
        this.port = new SerialPort({
          path: this.comPort,
          baudRate: this.baudRate,
          autoOpen: false
        });

        this.port.open((err) => {
          this.isConnecting = false;
          if (!this.isReading || !this.port) return;
          if (err) {
            console.error(`[SerialPort] Failed to open port ${this.comPort}:`, err.message);
            this.emit('data', { value: 'Offline' });
            this._scheduleReconnect();
            return;
          }

          console.log(`[SerialPort] Port ${this.comPort} opened successfully.`);
          this._setupListeners();
          this._armStaleTimer();
        });

      } catch (err) {
        this.isConnecting = false;
        console.error('[SerialPort] Error during connection setup:', err);
        this._scheduleReconnect();
      }
    });
  }

  _setupListeners() {
    if (!this.port) return;
    let buffer = '';
    this.lastEmitted = null; // so the first reading after a reconnect replaces 'Offline'

    // Each indicator brand frames its stream differently:
    //   Weitex  - continuous stream, frames separated by 'z'
    //   Icom    - frames separated by ':', reading is weight x 10
    //   Essae   - frames separated by ':', repeats each reading, so only changes are sent on
    //   Avery / Generic - one reading per CR/LF line
    const proto = String(this.protocol || 'Generic').toLowerCase();
    const delimiter = proto === 'weitex' ? /[zZ]+/
      : (proto === 'icom' || proto === 'essae') ? /[:\r\n]+/
      : /[\r\n]+/;

    this.port.on('data', (data) => {
      this._armStaleTimer();
      buffer += data.toString('utf8');
      const frames = buffer.split(delimiter);
      buffer = frames.pop(); // Keep the last incomplete frame
      // Guard against a wrong protocol choice never producing a delimiter.
      if (buffer.length > 256) buffer = '';

      for (const frame of frames) {
        const numeric = frame.trim().replace(/[^0-9.-]/g, '');
        if (!numeric) continue;

        let value = numeric;
        if (proto === 'icom') {
          const n = Number(numeric);
          if (!Number.isFinite(n)) continue;
          value = String(n / 10);
        }

        if (proto === 'essae' && value === this.lastEmitted) continue;
        this.lastEmitted = value;
        this.emit('data', { value });
      }
    });

    this.port.on('close', () => {
      console.warn(`[SerialPort] Port ${this.comPort} closed.`);
      this.emit('data', { value: 'Offline (Connecting...)' });
      this._scheduleReconnect();
    });

    this.port.on('error', (err) => {
      console.error(`[SerialPort] Port ${this.comPort} error:`, err.message);
      this.emit('data', { value: 'Offline (Connecting...)' });
      this._scheduleReconnect();
    });
  }

  _scheduleReconnect() {
    if (!this.isReading) return;
    this._clearStaleTimer();
    if (this.reconnectTimer) return; // Already scheduled

    console.log(`[SerialPort] Retrying connection to ${this.comPort} in 3 seconds...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect();
    }, 3000);
  }
}

module.exports = SerialPortReader;
