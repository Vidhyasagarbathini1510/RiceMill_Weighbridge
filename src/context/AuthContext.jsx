// Holds the JWT + user across the app, persisted to localStorage.
import React, { createContext, useContext, useState } from 'react';
import { api } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);

  async function login(username, password) {
    const data = await api.login(username, password);
    localStorage.setItem('noris_token', data.token);
    localStorage.setItem('noris_user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }

  function logout() {
    api.logout().catch(() => {}); // best-effort audit log
    localStorage.removeItem('noris_token');
    localStorage.removeItem('noris_user');
    setToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ token, user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
