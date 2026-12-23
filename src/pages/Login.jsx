import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import norisLogo from '../assets/logo.jpg';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!username.trim()) {
      setErr('Please enter username');
      return;
    }
    if (!password) {
      setErr('Please enter password');
      return;
    }
    setErr(null); setBusy(true);
    try { 
      await login(username.trim(), password); 
      navigate('/'); 
    }
    catch (e) { 
      setErr(e.message || 'Invalid username or password'); 
    }
    finally { 
      setBusy(false); 
    }
  }

  return (
    <div className="noris-login">
      {/* Brand / marketing panel — hidden below 992px */}
      <aside className="noris-login__aside">
        <div className="noris-login__brand">
          <div className="noris-login__mark">
            <img src={norisLogo} alt="Noris" />
          </div>
          <div>
            <b>NORIS</b>
            <span>Weighbridge System</span>
          </div>
        </div>

        <div className="noris-login__pitch">
          <h1>Command your weighbridge<br />and site cameras in one place.</h1>
          <p>Live weight capture, RTSP camera monitoring, and complete
             weighment records — built for the plant floor.</p>
        </div>

        <div className="noris-login__stats">
          <div className="noris-login__stat">
            <b>Live</b>
            <span>Weight Feed</span>
          </div>
          <div className="noris-login__stat">
            <b>RTSP</b>
            <span>Camera Grid</span>
          </div>
          <div className="noris-login__stat">
            <b>24×7</b>
            <span>Operations</span>
          </div>
        </div>
      </aside>

      {/* Sign-in panel */}
      <main className="noris-login__panel">
        <div className="noris-login__card">
          <h2>Sign in</h2>
          <p className="sub">Enter your operator credentials to continue.</p>

          {err && <div className="alert alert-danger py-2">{err}</div>}

          <div className="noris-login__field">
            <label htmlFor="noris-user">Username</label>
            <input
              id="noris-user"
              className="form-control"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
              autoComplete="off"
              onKeyDown={(e) => e.key === 'Enter' && document.getElementById('noris-pass')?.focus()}
            />
          </div>

          <div className="noris-login__field">
            <label htmlFor="noris-pass">Password</label>
            <div style={{ position: 'relative' }}>
              <input
                id="noris-pass"
                type={showPassword ? 'text' : 'password'}
                className="form-control"
                style={{ paddingRight: 44 }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                title={showPassword ? 'Hide password' : 'Show password'}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute', top: 0, bottom: 0, right: 8, width: 32,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'none', border: 0, padding: 0, cursor: 'pointer', color: '#6b7280'
                }}
              >
                {showPassword ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <button className="btn btn-primary w-100 btn-lg mt-2" onClick={submit} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign In'}
          </button>

          <div className="noris-login__foot">
            NORIS CCTV · Weighbridge Operations Console
          </div>
        </div>
      </main>
    </div>
  );
}
