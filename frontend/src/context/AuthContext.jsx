import { useEffect, useState } from 'react';
import AuthContext from './auth-context';
import api, {
  clearStoredSession,
  getStoredTokens,
  getStoredUser,
  setStoredSession
} from '../services/api';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => getStoredUser());
  const [loading, setLoading] = useState(() => Boolean(getStoredTokens().accessToken));

  useEffect(() => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setLoading(false);
      return;
    }

    api
      .get('/auth/me')
      .then((res) => {
        const fetchedUser = res.data?.data?.user;
        if (fetchedUser) {
          setUser(fetchedUser);
          setStoredSession({ user: fetchedUser });
        }
      })
      .catch(() => {
        clearStoredSession();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (email, password) => {
    try {
      const res = await api.post('/auth/login', { email, password });
      const { accessToken, refreshToken, user: loggedInUser } = res.data.data;
      setStoredSession({ accessToken, refreshToken, user: loggedInUser });
      setUser(loggedInUser);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        message: err.response?.data?.message || 'Unable to sign in. Check your credentials.'
      };
    }
  };

  const register = async ({ email, password, role, organizationId }) => {
    try {
      const res = await api.post('/auth/register', {
        email,
        password,
        role,
        organizationId
      });
      const { accessToken, refreshToken, user: createdUser } = res.data.data;
      setStoredSession({ accessToken, refreshToken, user: createdUser });
      setUser(createdUser);
      return { success: true };
    } catch (err) {
      const details = err.response?.data?.error?.details;
      const firstDetail = Array.isArray(details) && details.length > 0 ? details[0].message : null;
      return {
        success: false,
        message: firstDetail || err.response?.data?.message || 'Registration failed.'
      };
    }
  };

  const logout = async () => {
    const { refreshToken } = getStoredTokens();
    try {
      if (refreshToken) {
        await api.post('/auth/logout', { refreshToken });
      }
    } catch {
      // Proceed with local cleanup even if server logout fails
    } finally {
      clearStoredSession();
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
