'use strict';

const http = require('http');
const { EventEmitter } = require('events');

class NetronReader extends EventEmitter {
  constructor(url = 'http://192.168.0.50/raw', intervalMs = 500) {
    super();
    this.url = url;
    this.baseInterval = intervalMs;
    this.currentInterval = intervalMs;
    this.timer = null;
    this.isReading = false;
    this.activeRequest = null;
    this.lastValue = null;
    this.failCount = 0;
    // Only declare the scale offline after several consecutive failures, so a
    // single dropped read on this flaky single-connection device doesn't blank
    // out the last good weight.
    this.offlineThreshold = 3;
  }

  start() {
    if (this.isReading) return;
    this.isReading = true;
    this._poll();
  }

  stop(cb) {
    this.isReading = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.activeRequest) {
      try { this.activeRequest.destroy(); } catch (_) {}
      this.activeRequest = null;
    }
    if (cb) cb();
  }

  _poll() {
    if (!this.isReading) return;

    if (this.activeRequest) {
      try { this.activeRequest.destroy(); } catch (_) {}
      this.activeRequest = null;
    }

    let finished = false;
    let watchdog = null;
    const finish = (err, data) => {
      if (finished) return;
      finished = true;
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      this.activeRequest = null;

      if (err) {
        this.failCount++;
        // Gentle backoff capped at 5s so we recover quickly once the device
        // frees up, without hammering it (or exhausting libuv threads).
        this.currentInterval = Math.min(this.currentInterval * 1.5, 5000);
        if (this.failCount >= this.offlineThreshold || this.lastValue === null) {
          this.emit('data', { value: 'Offline' });
        } else {
          // Keep showing the last known weight through a brief dropout.
          this.emit('data', { value: this.lastValue });
        }
      } else {
        // Reset to original speed on success
        this.failCount = 0;
        this.lastValue = data;
        this.currentInterval = this.baseInterval;
        this.emit('data', { value: data });
      }

      this._scheduleNext();
    };

const req = http.get(this.url, { timeout: 4000, agent: false }, (res) => {

  console.log("STATUS:", res.statusCode);

  let rawData = '';

  res.setEncoding('utf8');

  res.on('data', (chunk) => {
    rawData += chunk;
  });

  res.on('end', () => {
    console.log("RAW RESPONSE:", rawData);

    try {
      const parsed = this._parseData(rawData);
      console.log("PARSED:", parsed);
      finish(null, parsed);
    } catch (e) {
      console.error("PARSE ERROR:", e);
      finish(e);
    }
  });
});

    this.activeRequest = req;

    req.on('error', (err) => {
      console.error('HTTP ERROR:', err.message);
      finish(err);
    });

    // http.get's `timeout` option only tells us the socket went idle — it does
    // NOT abort the request. Destroying it is what turns the stall into an
    // 'error' event; without that, `finish` never ran, _scheduleNext() was
    // never called and the whole poll loop died silently, freezing the weight
    // label on its last value until the app was restarted.
    req.on('timeout', () => {
      console.error('REQUEST TIMEOUT — aborting stalled read');
      try { req.destroy(new Error('Request timed out')); } catch (_) {}
      finish(new Error('Request timed out'));
    });

    // Last-resort guard. If the request neither responds, errors nor times out
    // (which is what happens when the main process was blocked mid-read, e.g.
    // by a table clear), this still closes the cycle so polling continues.
    watchdog = setTimeout(() => {
      if (finished) return;
      console.error('[Netron] Read stalled with no response — recovering');
      try { req.destroy(new Error('Read stalled')); } catch (_) {}
      finish(new Error('Read stalled'));
    }, 8000);
  }

  _scheduleNext() {
    if (!this.isReading) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this._poll(), this.currentInterval);
  }

  _parseData(data) {
    if (typeof data !== 'string') {
      data = String(data);
    }

    // Strip HTML tags if there are any
    if (data.includes('<') && data.includes('>')) {
      data = data.replace(/<[^>]*>/g, ' ').trim();
    }

    // Try parsing as JSON
    try {
      const parsed = JSON.parse(data);
      // Netron indicator returns { "raw": <number> } at /data
      if (parsed.raw !== undefined) {
        return `${parsed.raw}`;
      }
      if (parsed.weight !== undefined) {
        return `${parsed.weight} ${parsed.unit || 'kg'}`;
      }
      if (parsed.value !== undefined) {
        return `${parsed.value}`;
      }
      if (parsed.data !== undefined) {
        return `${parsed.data}`;
      }
    } catch (e) {
      // Not JSON
    }

    // Clean up carriage returns/newlines and extra spaces
    let cleaned = data.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

    if (cleaned.length > 0 && cleaned.length < 30) {
      return cleaned;
    }

    return 'No Data';
  }
}

module.exports = NetronReader;
