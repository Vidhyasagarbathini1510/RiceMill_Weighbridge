'use strict';
/**
 * FfmpegFmp4.js
 * ----------------------------------------------------------------------------
 * The PRODUCTION rendering pipeline — low CPU, low latency, scales to many
 * cameras.
 *
 * Instead of re-encoding to JPEG, we ask FFmpeg to COPY the camera's existing
 * H.264 bitstream (no decode/encode on our machine) and wrap it in "fragmented
 * MP4". The browser/Chromium inside Electron then decodes H.264 in hardware via
 * Media Source Extensions (MSE). Electron ships with proprietary codecs enabled,
 * so H.264 playback works out of the box.
 *
 *   RTSP camera ──▶ FFmpeg (-c:v copy, wrap as fMP4) ──▶ stdout ──▶ Electron
 *                                                                     │
 *                                                                     ▼
 *                                              IPC segments ──▶ MSE SourceBuffer ──▶ <video>
 *
 * FFmpeg command explained:
 *   -rtsp_transport tcp                          reliable RTP-over-TCP
 *   -i <url>                                     input camera
 *   -an                                          drop audio (optional)
 *   -c:v copy                                    DO NOT re-encode -> tiny CPU cost
 *   -f mp4                                       MP4 container
 *   -movflags frag_keyframe+empty_moov+default_base_moof   make it *streamable*
 *   pipe:1                                       write fMP4 to stdout
 *
 * The renderer appends each chunk to a MediaSource SourceBuffer (see
 * src/components/CameraPlayer.jsx, fMP4 branch).
 * ----------------------------------------------------------------------------
 */
const { spawn } = require('child_process');

class FfmpegFmp4 {
  constructor(url, onSegment, ffmpegPath = 'ffmpeg', log = console) {
    this.url = url;
    this.onSegment = onSegment; // called with raw fMP4 Buffers
    this.ffmpegPath = ffmpegPath;
    this.log = log;
    this.proc = null;
    this.stopped = false;
    this.restartTimer = null;
    this.initSegment = null;
    // The video pieces since the camera's last keyframe. A player that opens a camera that is already
    // running is given these straight after the stream header, so it can show a picture at once
    // instead of waiting for the next keyframe.
    this.gop = [];
    this.gopBytes = 0;
    this._pending = Buffer.alloc(0);
    this._ftyp = null;
    this._moof = null;
  }

  // Called for every complete top-level box of the fragmented MP4 stream
  _onBox(type, box) {
    if (type === 'ftyp') { this._ftyp = box; return; }
    if (type === 'moov') {
      const init = this._ftyp ? Buffer.concat([this._ftyp, box]) : box;
      this.initSegment = init;
      this.gop = [];
      this.gopBytes = 0;
      if (!this.stopped) this.onSegment(init);
      return;
    }
    if (type === 'moof') { this._moof = box; return; }
    if (type === 'mdat' && this._moof) {
      const fragment = Buffer.concat([this._moof, box]);
      const isKey = FfmpegFmp4.isKeyFragment(this._moof);
      this._moof = null;
      if (isKey) { this.gop = [fragment]; this.gopBytes = fragment.length; }
      else if (this.gop.length > 0) {
        this.gop.push(fragment);
        this.gopBytes += fragment.length;
        if (this.gopBytes > 16 * 1024 * 1024) { this.gop = []; this.gopBytes = 0; } // safety cap
      }
      if (!this.stopped) this.onSegment(fragment);
    }
  }

  // True when the fragment's first picture is a keyframe (the muxer flags it in the 'trun' box)
  static isKeyFragment(moof) {
    try {
      const i = moof.indexOf('trun');
      if (i < 0) return false;
      const flags = moof.readUIntBE(i + 5, 3);
      let off = i + 12;
      if (flags & 0x1) off += 4;               // data offset
      let sampleFlags = null;
      if (flags & 0x4) sampleFlags = moof.readUInt32BE(off);                       // first-sample flags
      else if (flags & 0x400) {                                                     // per-sample flags
        let o = off;
        if (flags & 0x100) o += 4;
        if (flags & 0x200) o += 4;
        sampleFlags = moof.readUInt32BE(o);
      }
      return sampleFlags !== null && (sampleFlags & 0x10000) === 0;                 // not a non-sync sample
    } catch (_) { return false; }
  }

  start() {
    if (this.stopped) return;
    if (this.proc) this.stop(false);
    this.initSegment = null;
    this.gop = [];
    this.gopBytes = 0;
    this._pending = Buffer.alloc(0);
    this._ftyp = null;
    this._moof = null;

    const args = [
      '-rtsp_transport', 'tcp',
      '-timeout', '5000000', // 5s RTSP socket timeout (microseconds)
      '-reorder_queue_size', '512',
      '-max_delay', '200000',
      '-fflags', 'nobuffer+discardcorrupt+fastseek+flush_packets',
      '-flags', 'low_delay',
      '-probesize', '65536', // Fast 64KB probe for instant stream discovery (a bigger probe delays start by ~3 s)
      '-analyzeduration', '0', // Do not wait/buffer for 1s analysis
      '-i', this.url,
      '-an',
      '-c:v', 'copy',
      '-flush_packets', '1',
      '-avoid_negative_ts', 'make_zero',
      '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      // Cut a fragment every 200 ms instead of only at keyframes. Without this the picture
      // is held back until the camera's next keyframe (2 s on one camera, longer on others),
      // which looks like a delay and starved the stall watchdog below.
      '-frag_duration', '200000',
      'pipe:1',
    ];
    this.log.line('sys', 'Spawning FFmpeg (fMP4 copy pipeline).');
    try {
      this.proc = spawn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const thisProc = this.proc; // events of an OLD process must never touch a newer one

      const spawnedAt = Date.now();
      let lastDataAt = Date.now();
      let gotData = false;
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (this.stopped || !this.proc) return;
        // Dead/hung stream -> auto-recover. A camera that is still connecting gets 15 s to send
        // its first data; after that, 6 s of silence means the stream has really stalled.
        const silentMs = Date.now() - lastDataAt;
        const limit = gotData ? 6000 : 15000;
        if (silentMs > limit && Date.now() - spawnedAt > limit) {
          this.log.line('sys', 'Stream heartbeat lost (camera idle or socket dropped). Auto-restarting FFmpeg...');
          this.stop(false);
          this.start();
        }
      }, 2000);
      
      this.proc.stdout.on('data', (chunk) => {
        if (this.proc !== thisProc) return;
        lastDataAt = Date.now();
        gotData = true;
        // Re-assemble whole MP4 boxes from the arbitrary chunks the pipe delivers
        this._pending = Buffer.concat([this._pending, chunk]);
        while (this._pending.length >= 8) {
          const size = this._pending.readUInt32BE(0);
          if (size < 8) { this._pending = Buffer.alloc(0); break; } // not a box header: drop and resync
          if (this._pending.length < size) break;                   // wait for the rest of the box
          const type = this._pending.toString('latin1', 4, 8);
          const box = Buffer.from(this._pending.subarray(0, size));
          this._pending = this._pending.subarray(size);
          this._onBox(type, box);
        }
      });

      this.proc.stderr.on('data', (d) => {
        const s = d.toString();
        if (/error|failed|Connection|Stream #/i.test(s)) this.log.line('ff', s.trim());
      });
      
      this.proc.on('close', (code) => {
        this.log.line('sys', `ffmpeg exited (${code}).`);
        // A process that was already replaced (restart / stop): nothing left to clean up or restart
        if (this.proc !== thisProc) return;
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        this.proc = null;
        if (!this.stopped) {
          // Auto-reconnect after 1s if process closed unexpectedly
          if (this.restartTimer) clearTimeout(this.restartTimer);
          this.restartTimer = setTimeout(() => {
            if (!this.stopped) {
              this.log.line('sys', 'Auto-reconnecting FFmpeg RTSP stream...');
              this.start();
            }
          }, 1000);
        }
      });

      this.proc.on('error', (err) => {
        this.log.line('err', `FFmpeg process error: ${err.message}`);
      });
    } catch (err) {
      this.log.line('err', `Failed to spawn FFmpeg: ${err.message}`);
    }
  }

  stop(markStopped = true) {
    if (markStopped) this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.proc) {
      try { this.proc.kill('SIGKILL'); } catch (_) {}
      this.proc = null;
    }
  }
}

module.exports = FfmpegFmp4;
