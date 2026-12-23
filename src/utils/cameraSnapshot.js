// cameraSnapshot.js - Capture live camera feed snapshots as neat, crisp, clean images (~25-30 KB)
function compressElementToTargetDataUrl(el) {
  if (!el) return null;
  try {
    const srcW = el.naturalWidth || el.videoWidth || el.clientWidth || 1280;
    const srcH = el.naturalHeight || el.videoHeight || el.clientHeight || 720;

    if (!srcW || !srcH) return null;

    // 640px max width preserves neat, crisp, and clean vehicle & plate details
    const maxW = 640;
    const scale = srcW > maxW ? maxW / srcW : 1;
    const targetW = Math.max(120, Math.round(srcW * scale));
    const targetH = Math.max(90, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(el, 0, 0, targetW, targetH);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    return dataUrl;
  } catch (e) {
    console.error('[CameraSnapshot] Error compressing frame:', e);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Each camera keeps its own slot: the lower camera id is always image 1 and the next one image 2,
// so a camera that is not ready at the moment of saving leaves ITS slot empty instead of pushing
// the other camera's picture into the wrong one. A camera that is not ready also falls back to
// its last good picture (taken in the background every 2 seconds, kept for 30 seconds), which
// covers the moment a video player is restarting.
// ---------------------------------------------------------------------------
const frameCache = new Map(); // cameraId -> { dataUrl, at }
const CACHE_MAX_AGE_MS = 30000;

const isReady = el => (el.tagName === 'VIDEO'
  ? el.readyState >= 2 && el.videoWidth > 0
  : el.complete && el.naturalWidth > 50);

// One element per camera that is on screen, lowest camera id first
function cameraElements() {
  const seen = new Set();
  const out = [];
  document.querySelectorAll('video[data-camera-id], img[data-camera-id]').forEach(el => {
    const id = el.getAttribute('data-camera-id');
    if (!seen.has(id)) { seen.add(id); out.push({ id, el }); }
  });
  return out.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
}

function grabCamera({ id, el }) {
  if (isReady(el)) {
    const dataUrl = compressElementToTargetDataUrl(el);
    if (dataUrl) {
      frameCache.set(id, { dataUrl, at: Date.now() });
      return dataUrl;
    }
  }
  const cached = frameCache.get(id);
  return cached && Date.now() - cached.at <= CACHE_MAX_AGE_MS ? cached.dataUrl : null;
}

if (typeof window !== 'undefined') {
  setInterval(() => {
    try {
      cameraElements().forEach(({ id, el }) => {
        if (!isReady(el)) return;
        const dataUrl = compressElementToTargetDataUrl(el);
        if (dataUrl) frameCache.set(id, { dataUrl, at: Date.now() });
      });
    } catch (_) { /* never let the background grab break the page */ }
  }, 2000);
}

export function captureCameraSnapshot() {
  try {
    const cams = cameraElements();
    if (cams.length > 0) {
      return {
        image_base64: cams[0] ? grabCamera(cams[0]) : null,
        image_base64_2: cams[1] ? grabCamera(cams[1]) : null
      };
    }

    // Fallback for any video / image that is not a CameraPlayer
    const candidates = Array.from(document.querySelectorAll('.camera-tile video, .camera-tile img, video.camera-media, img.camera-media, .wb-cam-tile video, .wb-cam-tile img, video, img'));
    const uniqueEls = Array.from(new Set(candidates));

    const videoEls = uniqueEls.filter(el => {
      // Exclude non-camera UI assets
      if (el.tagName === 'IMG') {
        const src = el.getAttribute('src') || '';
        if (src.includes('logo') || src.includes('icon') || src.includes('avatar') || src.includes('svg')) {
          return false;
        }
        return el.complete && (el.naturalWidth > 50 || el.clientWidth > 50);
      }
      if (el.tagName === 'VIDEO') {
        return (el.readyState >= 1 || el.currentTime > 0) && (el.videoWidth > 0 || el.clientWidth > 0);
      }
      return false;
    });

    return {
      image_base64: videoEls[0] ? compressElementToTargetDataUrl(videoEls[0]) : null,
      image_base64_2: videoEls[1] ? compressElementToTargetDataUrl(videoEls[1]) : null
    };
  } catch (e) {
    console.error('[CameraSnapshot] Error capturing snapshot:', e);
    return {
      image_base64: null,
      image_base64_2: null
    };
  }
}
