// Settings > Software Update: current version, check for updates, download / install, and the
// Auto update on/off switch. The work is done by electron/services/updateService.js.
import React, { useEffect, useState } from 'react';

const fmt = (iso) => {
  if (!iso) return 'Not checked yet';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function UpdateSettings() {
  const api = window.electronAPI?.update;
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!api) return undefined;
    let alive = true;
    api.getState().then((st) => alive && setS(st)).catch(() => {});
    const off = api.onState((st) => alive && setS(st));
    return () => { alive = false; if (off) off(); };
  }, [api]);

  if (!api) {
    return <div className="alert alert-warning">Software updates are available inside the desktop app only.</div>;
  }
  if (!s) return <div className="text-secondary p-3">Loading…</div>;

  const run = async (fn) => {
    setBusy(true);
    try { setS(await fn()); } catch (_) { /* the state event reports problems */ } finally { setBusy(false); }
  };

  const disabled = s.status === 'disabled';
  const working = s.status === 'checking' || s.status === 'downloading';

  let headline = 'You are up to date';
  let tone = 'success';
  if (disabled) { headline = s.message || 'Updates are not available'; tone = 'secondary'; }
  else if (s.status === 'checking') { headline = 'Checking for updates…'; tone = 'primary'; }
  else if (s.status === 'available') { headline = `Version ${s.version} is available`; tone = 'warning'; }
  else if (s.status === 'downloading') { headline = `Downloading version ${s.version || ''}…`; tone = 'primary'; }
  else if (s.status === 'downloaded') { headline = `Version ${s.version} is ready to install`; tone = 'success'; }
  else if (s.status === 'error') { headline = s.message || 'The update check failed'; tone = 'danger'; }
  else if (s.status === 'idle') { headline = 'Press “Check for updates” to look for a newer version'; tone = 'secondary'; }

  return (
    <div className="card shadow-sm border-0" style={{ maxWidth: 720 }}>
      <div className="card-header bg-white fw-bold py-2">⬇️ Software Update</div>
      <div className="card-body">
        <div className="d-flex flex-wrap gap-4 mb-3">
          <div>
            <div className="text-secondary" style={{ fontSize: '0.72rem' }}>Installed version</div>
            <div className="fw-bold fs-5">{s.currentVersion}</div>
          </div>
          <div>
            <div className="text-secondary" style={{ fontSize: '0.72rem' }}>Last checked</div>
            <div className="fw-semibold" style={{ fontSize: '0.9rem' }}>{fmt(s.lastChecked)}</div>
          </div>
        </div>

        <div className={`alert alert-${tone} py-2 mb-3`} style={{ fontSize: '0.88rem' }}>{headline}</div>

        {s.status === 'downloading' && (
          <div className="progress mb-3" style={{ height: 18 }}>
            <div className="progress-bar progress-bar-striped progress-bar-animated" style={{ width: `${s.percent || 0}%` }}>{s.percent || 0}%</div>
          </div>
        )}

        <div className="d-flex flex-wrap gap-2 mb-4">
          <button className="btn btn-sm btn-dark px-3" disabled={disabled || working || busy} onClick={() => run(api.check)}>
            🔄 Check for updates
          </button>
          {s.status === 'available' && (
            <button className="btn btn-sm btn-primary px-3" disabled={busy} onClick={() => run(api.download)}>⬇️ Download version {s.version}</button>
          )}
          {s.status === 'downloaded' && (
            <button
              className="btn btn-sm btn-success px-3"
              disabled={busy}
              onClick={() => {
                if (window.confirm('The app will close and restart to install the update.\n\nMake sure no vehicle is on the weighbridge. Continue?')) run(api.install);
              }}
            >
              ✅ Restart &amp; install now
            </button>
          )}
        </div>

        <div className="border-top pt-3">
          <div className="form-check form-switch d-flex align-items-center gap-2 ps-0">
            <input
              className="form-check-input ms-0"
              type="checkbox"
              role="switch"
              id="auto-update-switch"
              style={{ width: '2.6em', height: '1.4em', cursor: 'pointer' }}
              checked={!!s.autoUpdate}
              disabled={disabled || busy}
              onChange={(e) => run(() => api.setAuto(e.target.checked))}
            />
            <label className="form-check-label fw-semibold" htmlFor="auto-update-switch" style={{ cursor: 'pointer' }}>
              Auto update {s.autoUpdate ? 'is ON' : 'is OFF'}
            </label>
          </div>
          <div className="text-secondary mt-1" style={{ fontSize: '0.78rem' }}>
            {s.autoUpdate
              ? 'The app checks for a new version when it starts and every 4 hours, downloads it, then asks you to restart.'
              : 'Nothing is checked or downloaded by itself. Use “Check for updates” when you want to update.'}
          </div>
        </div>
      </div>
    </div>
  );
}
