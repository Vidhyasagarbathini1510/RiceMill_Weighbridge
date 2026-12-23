// ---------------------------------------------------------------------------
// CameraPlayer.jsx
// ---------------------------------------------------------------------------
// The component that actually shows a live camera. It supports BOTH render
// modes exposed by the Electron backend:
//
//   mode="mjpeg" -> receives one JPEG Buffer per frame over IPC ("camera:frame")
//                   and paints it into an <img> via an object URL. Simple.
//
//   mode="fmp4"  -> receives fragmented-MP4 chunks over IPC ("camera:segment")
//                   and feeds them into a MediaSource SourceBuffer attached to a
//                   <video>. Low CPU / low latency, scales to many cameras.
//
// It also asks Electron to open the stream on mount and to close it on unmount,
// so leaving a page tears the FFmpeg process and RTSP session down cleanly.
// ---------------------------------------------------------------------------
import React, { useEffect, useRef, useState } from 'react';

export default function CameraPlayer({ camera, mode = 'fmp4', handshake = false, objectFit, style }) {
  const imgRef = useRef(null);
  const videoRef = useRef(null);
  const [error, setError] = useState(null);
  const lastUrl = useRef(null);
  // Bumping `attempt` rebuilds the player (same as pressing Refresh) while the camera stream keeps running.
  const [attempt, setAttempt] = useState(0);
  const attemptsRef = useRef(0);
  // Last good picture, shown while the player reconnects so the tile never goes blank
  const lastPictureRef = useRef(null);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) { setError('Electron bridge unavailable (run inside the desktop app).'); return; }

    let mediaSource = null;
    let sourceBuffer = null;
    let isDisposed = false;
    const queue = []; // fMP4 chunks waiting for the SourceBuffer to be ready

    // ----- MJPEG: swap the <img> src each frame -----
    function handleFrame({ cameraId, data }) {
      if (isDisposed || cameraId !== camera.id || !imgRef.current) return;
      const blob = new Blob([data], { type: 'image/jpeg' });
      const url = URL.createObjectURL(blob);
      imgRef.current.src = url;
      // Revoke the previous URL to avoid leaking memory (one per frame!).
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
      lastUrl.current = url;
    }

    // Prune old buffered video to prevent MSE buffer from exceeding quota and freezing
    function pruneBuffer() {
      if (!sourceBuffer || sourceBuffer.updating || !videoRef.current) return;
      if (!mediaSource || mediaSource.readyState !== 'open') return;
      try {
        const video = videoRef.current;
        if (sourceBuffer.buffered && sourceBuffer.buffered.length > 0) {
          const start = sourceBuffer.buffered.start(0);
          const current = video.currentTime;
          // Keep only the last 6 seconds of history behind playhead
          if (current - start > 8) {
            sourceBuffer.remove(start, current - 4);
          }
        }
      } catch (_) {}
    }

    // ----- fMP4: append chunks to the MediaSource -----
    function pump() {
      if (isDisposed || !sourceBuffer || sourceBuffer.updating || queue.length === 0) return;
      if (!mediaSource || mediaSource.readyState !== 'open') return;
      try {
        const chunk = queue.shift();
        if (chunk) {
          sourceBuffer.appendBuffer(chunk);
        }
      } catch (e) {
        // If buffer is full, evict older buffered ranges behind playhead
        if (sourceBuffer && !sourceBuffer.updating && sourceBuffer.buffered && sourceBuffer.buffered.length > 0 && mediaSource && mediaSource.readyState === 'open') {
          try {
            const video = videoRef.current;
            const current = video ? video.currentTime : 0;
            const start = sourceBuffer.buffered.start(0);
            if (current - start > 4) {
              sourceBuffer.remove(start, current - 2);
            }
          } catch (_) {}
        }
      }
    }

    const playerId = 'player-' + Math.random().toString(36).slice(2, 9);

    let hasInit = false;
    let received = 0; // media chunks received for this player (0 = nothing has reached it yet)
    const FAST_RETRIES = 10;
    let slowRetryTimer = null;
    // Never gives up: the first 10 rebuilds are immediate, after that one try every 15 s, so a camera
    // that was switched off or unplugged comes back on its own as soon as it is reachable again.
    const rebuildPlayer = (counted = true) => {
      if (isDisposed) return;
      if (counted) {
        attemptsRef.current += 1;
        if (attemptsRef.current > FAST_RETRIES) {
          if (!slowRetryTimer) {
            slowRetryTimer = setTimeout(() => { slowRetryTimer = null; if (!isDisposed) setAttempt(a => a + 1); }, 15000);
          }
          return;
        }
      }
      setAttempt(a => a + 1);
    };

    function handleSegment({ cameraId, data, targetPlayerId }) {
      if (isDisposed || cameraId !== camera.id) return;
      if (targetPlayerId && targetPlayerId !== playerId) return;
      const u8 = new Uint8Array(data);
      // 'ftyp' at byte 4 = the start of a new stream header. If we already have one, FFmpeg
      // reconnected, and the old MediaSource cannot continue cleanly, so rebuild it.
      const isInit = u8.length > 8 && u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70;
      if (isInit && hasInit) { rebuildPlayer(false); return; }
      if (isInit) hasInit = true;
      // A video piece that arrives before the stream header cannot be played; the header and the
      // pieces since the last keyframe are sent to a joining player right after it subscribes.
      if (!hasInit) return;
      received += 1;
      queue.push(u8);
      pump();
    }

    // Live-edge control. Seeking is what makes a live picture blink: a seek throws the decoder
    // away and it must wait for the next keyframe, and the seek itself fires "waiting", which used
    // to trigger the next seek - so the picture went blank over and over (about 13 times a second).
    // Now the player just plays and catches up with the live edge by playing slightly faster. It
    // seeks only to leave a real gap in the buffer, and never more than once every 3 seconds.
    let lastSeekAt = 0;
    const safeSeek = (time) => {
      const video = videoRef.current;
      if (!video || video.seeking || Date.now() - lastSeekAt < 3000) return;
      lastSeekAt = Date.now();
      video.currentTime = time;
    };

    const lockToLiveEdge = () => {
      const video = videoRef.current;
      if (!video) return;
      const ranges = video.buffered;
      if (ranges && ranges.length > 0) {
        const current = video.currentTime;
        const lastEnd = ranges.end(ranges.length - 1);

        let inRange = false;
        let nextStart = null;
        for (let i = 0; i < ranges.length; i++) {
          if (current >= ranges.start(i) - 0.05 && current <= ranges.end(i) + 0.05) { inRange = true; break; }
          if (ranges.start(i) > current && nextStart === null) nextStart = ranges.start(i);
        }

        if (!inRange) {
          // Behind the buffered data (start-up, or old data was trimmed): continue from the data we have.
          // Ahead of it (we caught up with the camera): do nothing, new data is on the way.
          if (nextStart !== null) safeSeek(nextStart);
          video.playbackRate = 1.0;
        } else {
          const delay = lastEnd - current;
          if (delay > 6.0) video.playbackRate = 2.0;
          else if (delay > 3.0) video.playbackRate = 1.5;
          else if (delay > 1.5) video.playbackRate = 1.25;
          else if (delay > 0.8) video.playbackRate = 1.1;
          else if (delay < 0.12) video.playbackRate = 0.95; // protect the buffer from running dry
          else video.playbackRate = 1.0;
        }
      }
      if (video.paused && !video.ended) {
        video.play().catch(() => {});
      }
    };

    const handleTimeUpdate = () => {
      lockToLiveEdge();
    };

    // "waiting" just means the camera has not delivered the next frame yet. Seeking does not help,
    // so only the gap / catch-up logic above runs.
    const handleStall = () => {
      lockToLiveEdge();
    };

    // Watchdog ONLY fires if video is genuinely stalled for multiple seconds
    let lastTime = -1;
    let freezeSeconds = 0;
    let pictureTick = 0;
    const watchdogTimer = setInterval(() => {
      if (isDisposed) return;
      const video = videoRef.current;
      if (!video) return;

      if (video.buffered && video.buffered.length > 0) {
        const ranges = video.buffered;
        const lastEnd = ranges.end(ranges.length - 1);
        const lastStart = ranges.start(ranges.length - 1);
        const delay = lastEnd - video.currentTime;
        
        // Ensure continuous play
        if (video.paused && !video.ended) {
          video.play().catch(() => {});
        }

        // Check if video currentTime has not moved for > 2.5 seconds
        if (Math.abs(video.currentTime - lastTime) < 0.05) {
          freezeSeconds++;
          // Still frozen after 5 s: rebuild the player like a manual refresh
          if (freezeSeconds >= 5) {
            freezeSeconds = 0;
            rebuildPlayer();
          }
        } else {
          freezeSeconds = 0;
        }
        lastTime = video.currentTime;
      }

      pruneBuffer();

      // Remember the last good picture (small, every 3 s) so a reconnect shows it instead of a blank tile
      pictureTick = (pictureTick + 1) % 3;
      if (pictureTick === 0 && video.readyState >= 2 && video.videoWidth > 0 && !video.paused) {
        try {
          const c = document.createElement('canvas');
          c.width = 320;
          c.height = Math.max(1, Math.round(320 * video.videoHeight / video.videoWidth));
          c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
          lastPictureRef.current = c.toDataURL('image/jpeg', 0.5);
          video.poster = lastPictureRef.current;
        } catch (_) { /* keep the previous picture */ }
      }
    }, 1000);

    // Startup check (this is what pressing Refresh used to fix by hand):
    //  - picture showing            -> all good
    //  - nothing received after 5 s -> the first data was missed, rebuild the player
    //  - data arriving but no picture yet -> it is just waiting for the camera's next keyframe,
    //    so keep waiting and only rebuild after 20 s
    let startupTimer = null;
    const startedAt = Date.now();
    const checkStartup = () => {
      if (isDisposed) return;
      const v = videoRef.current;
      const showing = v && v.readyState >= 2 && v.buffered && v.buffered.length > 0;
      if (showing) { attemptsRef.current = 0; return; }
      const waited = Date.now() - startedAt;
      if (received === 0 || waited >= 20000) { rebuildPlayer(); return; }
      startupTimer = setTimeout(checkStartup, 2000);
    };
    if (mode === 'fmp4') startupTimer = setTimeout(checkStartup, 5000);

    let unsubscribe;

    let mediaSourceUrl = null;

    const onSourceOpen = () => {
      if (isDisposed || !mediaSource || mediaSource.readyState !== 'open') return;
      if (sourceBuffer || mediaSource.sourceBuffers.length > 0) {
        sourceBuffer = sourceBuffer || mediaSource.sourceBuffers[0];
        return;
      }
      try {
        sourceBuffer = mediaSource.addSourceBuffer('video/mp4; codecs="avc1.42E01E"');
        sourceBuffer.addEventListener('updateend', () => {
          pruneBuffer();
          const video = videoRef.current;
          if (video && video.buffered && video.buffered.length > 0) {
            const firstStart = video.buffered.start(0);
            // Start from the first buffered frame (it begins at a keyframe) rather than the live tip
            if (video.currentTime < firstStart - 0.05) safeSeek(firstStart);
            if (video.paused) video.play().catch(() => {});
          }
          lockToLiveEdge();
          pump();
        });
        sourceBuffer.addEventListener('error', () => {
          pump();
        });
        pump();
      } catch (err) {
        console.error('[CameraPlayer] addSourceBuffer failed:', err);
      }
    };

    if (mode === 'fmp4') {
      mediaSource = new MediaSource();
      const videoEl = videoRef.current;
      if (videoEl) {
        mediaSourceUrl = URL.createObjectURL(mediaSource);
        videoEl.src = mediaSourceUrl;
        mediaSource.addEventListener('sourceopen', onSourceOpen);
        videoEl.addEventListener('timeupdate', handleTimeUpdate);
        videoEl.addEventListener('waiting', handleStall);
        videoEl.addEventListener('stalled', handleStall);
      }
      unsubscribe = api.onSegment(handleSegment);
    } else {
      unsubscribe = api.onFrame(handleFrame);
    }

    // Tell the main process to start streaming this camera.
    api.openCamera({ cameraId: camera.id, url: camera.rtsp_url, mode, handshake, playerId })
      .catch((e) => setError(e.message));

    // Cleanup on unmount / camera change.
    return () => {
      isDisposed = true;
      clearInterval(watchdogTimer);
      if (startupTimer) clearTimeout(startupTimer);
      if (slowRetryTimer) clearTimeout(slowRetryTimer);
      if (unsubscribe) unsubscribe();
      if (mode === 'fmp4' && videoRef.current) {
        videoRef.current.removeEventListener('timeupdate', handleTimeUpdate);
        videoRef.current.removeEventListener('waiting', handleStall);
        videoRef.current.removeEventListener('stalled', handleStall);
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      }
      if (mediaSource) {
        mediaSource.removeEventListener('sourceopen', onSourceOpen);
        if (mediaSource.readyState === 'open') {
          try {
            mediaSource.endOfStream();
          } catch (_) {}
        }
      }
      if (mediaSourceUrl) {
        URL.revokeObjectURL(mediaSourceUrl);
      }
      api.closeCamera({ cameraId: camera.id, playerId }).catch(() => {});
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
    };
  }, [camera.id, camera.rtsp_url, mode, handshake, attempt]);

  // The player renders the MEDIA only — never the frame. Every caller already
  // wraps it in its own sized tile (.camera-tile, .wb-cam-tile, the preview
  // modal's box), so claiming .camera-tile here nested a tile inside a tile:
  // a second border, inner rounded corners, an inner hover ring, and the
  // `max-height: 220px` short-screen clamp firing on the video itself.
  const mediaStyle = {
    ...(objectFit ? { objectFit } : {}),
    ...style
  };

  if (error) return <div className="camera-media camera-media-error" style={mediaStyle}>{error}</div>;
  return mode === 'fmp4'
    ? <video ref={videoRef} className="camera-media" data-camera-id={camera.id} style={mediaStyle} poster={lastPictureRef.current || undefined} autoPlay muted playsInline />
    : <img ref={imgRef} className="camera-media" data-camera-id={camera.id} style={mediaStyle} alt={camera.name} />;
}


