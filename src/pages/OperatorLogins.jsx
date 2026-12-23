// Operators Logins — add / edit / delete the users who can sign in.
// Left: entry form. Right: list of existing logins; click a row to edit it.
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import './operatorLogins.css';

const ROLES = [
  { value: 'admin', label: 'Admin' },
  { value: 'operator', label: 'Operator' },
];
const roleLabel = (r) => (ROLES.find((x) => x.value === r) || { label: r || '—' }).label;
const EMPTY = { id: null, full_name: '', username: '', password: '', role: 'operator' };

// SQLite CURRENT_TIMESTAMP is UTC "YYYY-MM-DD HH:MM:SS".
function fmtCreated(v) {
  if (!v) return '—';
  const d = new Date(String(v).replace(' ', 'T') + 'Z');
  return isNaN(d) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const EyeIcon = ({ open }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
    {!open && <line x1="2" y1="2" x2="22" y2="22" />}
  </svg>
);

export default function OperatorLogins() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [showPass, setShowPass] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { ok: bool, text }
  const [armedDeleteId, setArmedDeleteId] = useState(null); // login whose Delete was clicked once

  const load = () => api.users.list().then((u) => setUsers(u || [])).catch(() => setUsers([]));
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => `${u.username} ${u.full_name || ''} ${roleLabel(u.role)}`.toLowerCase().includes(q));
  }, [users, query]);
  const adminCount = users.filter((u) => u.role === 'admin').length;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const select = (u) => {
    setForm({ id: u.id, full_name: u.full_name || '', username: u.username, password: '', role: u.role || 'operator' });
    setShowPass(false);
    setNotice(null);
  };
  const clear = () => { setForm(EMPTY); setShowPass(false); setNotice(null); };

  const handleSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    const res = await api.users.save(form);
    setBusy(false);
    if (res?.success) {
      setNotice({ ok: true, text: form.id ? `Login "${form.username}" updated.` : `Login "${form.username}" created.` });
      setForm(EMPTY);
      setShowPass(false);
      load();
    } else {
      setNotice({ ok: false, text: res?.message || 'Could not save login.' });
    }
  };

  const handleDelete = async (target = form) => {
    if (!target.id) { setNotice({ ok: false, text: 'Select a login from the list to delete.' }); return; }
    if (user && user.username === target.username) {
      setNotice({ ok: false, text: 'You cannot delete the login you are signed in with.' });
      return;
    }
    // No popup: the first click arms the delete, a second click on the same login confirms it
    if (armedDeleteId !== target.id) {
      setArmedDeleteId(target.id);
      setNotice({ ok: false, text: `Click Delete again to remove login "${target.username}".` });
      setTimeout(() => setArmedDeleteId(cur => (cur === target.id ? null : cur)), 4000);
      return;
    }
    setArmedDeleteId(null);
    setBusy(true);
    const res = await api.users.remove(target.id);
    setBusy(false);
    if (res?.success) {
      setNotice({ ok: true, text: `Login "${target.username}" deleted.` });
      if (form.id === target.id) setForm(EMPTY);
      load();
    } else {
      setNotice({ ok: false, text: res?.message || 'Could not delete login.' });
    }
  };

  const editing = Boolean(form.id);

  return (
    <div className="opl d-flex flex-column gap-3">
      {/* Header card */}
      <div className="card p-3 border-0 shadow-sm opl-head">
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <h6 className="fw-bold text-dark m-0 d-flex align-items-center gap-2">
              <span>👤</span> Operators Logins
            </h6>
            <span className="badge bg-dark text-white px-2 py-1">{users.length} {users.length === 1 ? 'Login' : 'Logins'}</span>
            <span className="badge bg-light text-dark border px-2 py-1">{adminCount} Admin</span>
            <span className="badge bg-light text-dark border px-2 py-1">{users.length - adminCount} Operator</span>
          </div>
          <div className="d-flex align-items-center gap-2">
            <input
              className="form-control form-control-sm opl-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="button" className="btn btn-sm btn-primary fw-bold px-3" onClick={clear}>
              + New Login
            </button>
          </div>
        </div>
      </div>

      <div className="row g-3 align-items-stretch">
        {/* Form */}
        <div className="col-12 col-lg-4">
          <div className="card border-0 shadow-sm h-100 opl-panel">
            <div className="opl-panel-head">
              <span>{editing ? '✏️' : '➕'}</span>
              <b>{editing ? 'Edit Login' : 'New Login'}</b>
              {editing && <span className="badge bg-light text-dark border ms-auto">ID {form.id}</span>}
            </div>
            <form className="p-3 d-flex flex-column gap-3" onSubmit={handleSave} autoComplete="off">
              <div>
                <label className="form-label opl-label" htmlFor="opl-name">Operator Name</label>
                <input id="opl-name" className="form-control" value={form.full_name} onChange={set('full_name')} />
              </div>
              <div>
                <label className="form-label opl-label" htmlFor="opl-user">User ID</label>
                <input id="opl-user" className="form-control" value={form.username} onChange={set('username')} />
              </div>
              <div>
                <label className="form-label opl-label" htmlFor="opl-pass">Password</label>
                <div className="input-group">
                  <input
                    id="opl-pass"
                    className="form-control"
                    type={showPass ? 'text' : 'password'}
                    value={form.password}
                    onChange={set('password')}
                    autoComplete="new-password"
                  />
                  <button type="button" className="btn btn-outline-secondary opl-eye"
                          onClick={() => setShowPass((v) => !v)}
                          title={showPass ? 'Hide password' : 'Show password'}
                          aria-label={showPass ? 'Hide password' : 'Show password'}>
                    <EyeIcon open={showPass} />
                  </button>
                </div>
              </div>
              <div>
                <label className="form-label opl-label" htmlFor="opl-role">Login Type</label>
                <select id="opl-role" className="form-select" value={form.role} onChange={set('role')}>
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>

              {notice && (
                <div className={`alert py-2 px-3 mb-0 ${notice.ok ? 'alert-success' : 'alert-danger'}`} style={{ fontSize: '0.85rem' }}>
                  {notice.text}
                </div>
              )}

              <div className="d-flex gap-2 mt-1">
                <button type="submit" className="btn btn-success fw-bold flex-fill" disabled={busy}>
                  {editing ? 'Update Login' : 'Save Login'}
                </button>
                <button type="button" className="btn btn-outline-danger fw-bold" disabled={busy || !editing} onClick={() => handleDelete()}>
                  Delete
                </button>
                {editing && <button type="button" className="btn btn-outline-secondary" onClick={clear}>Cancel</button>}
              </div>
            </form>
          </div>
        </div>

        {/* List */}
        <div className="col-12 col-lg-8">
          <div className="card border-0 shadow-sm h-100 opl-panel">
            <div className="opl-panel-head">
              <span>📋</span>
              <b>Registered Logins</b>
              <span className="text-muted small ms-auto">Click a row to edit</span>
            </div>
            <div className="table-responsive opl-table-wrap">
              <table className="table table-hover align-middle mb-0 opl-table">
                <thead>
                  <tr>
                    <th style={{ width: 70 }}>ID</th>
                    <th>Operator</th>
                    <th>User ID</th>
                    <th>Password</th>
                    <th>Login Type</th>
                    <th>Created</th>
                    <th className="text-end" style={{ width: 90 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => {
                    const self = user && user.username === u.username;
                    return (
                      <tr key={u.id} className={form.id === u.id ? 'opl-on' : ''} onClick={() => select(u)}>
                        <td className="text-muted fw-semibold">{u.id}</td>
                        <td>
                          <div className="d-flex align-items-center gap-2">
                            <span className="opl-avatar">{(u.full_name || u.username || '?').trim().slice(0, 2).toUpperCase()}</span>
                            <span className="fw-semibold">{u.full_name || '—'}</span>
                            {self && <span className="badge bg-light text-dark border">You</span>}
                          </div>
                        </td>
                        <td className="fw-bold">{u.username}</td>
                        <td className="text-muted opl-dots">••••••••</td>
                        <td>
                          <span className={`opl-role ${u.role === 'admin' ? 'admin' : 'op'}`}>{roleLabel(u.role)}</span>
                        </td>
                        <td className="text-muted">{fmtCreated(u.created_at)}</td>
                        <td className="text-end" onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn btn-sm btn-link text-danger text-decoration-none fw-semibold p-0"
                                  disabled={busy || self} onClick={() => handleDelete(u)}>
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr><td colSpan={7} className="text-center text-muted py-5">
                      {users.length === 0 ? 'No logins yet. Create one using the form.' : 'No logins match your search.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
