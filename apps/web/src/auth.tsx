import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { pushOnLogout } from './push';
import { api, getToken, setToken } from './api';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: string[];
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  can: (p: string) => boolean;
  reload: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!getToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      setMe(await api.get<Me>('/auth/me'));
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const onLogout = () => setMe(null);
    window.addEventListener('pm-logout', onLogout);
    return () => window.removeEventListener('pm-logout', onLogout);
  }, [load]);

  const login = async (email: string, password: string) => {
    const { token } = await api.post<{ token: string }>('/auth/login', { email, password });
    setToken(token);
    await load();
  };
  const logout = () => {
    // Este aparelho para de receber os avisos de quem saiu (precisa do login para avisar o servidor).
    void pushOnLogout().finally(() => {
      setToken(null);
      setMe(null);
    });
  };
  const can = (p: string) => !!me?.permissions.includes(p);

  return <Ctx.Provider value={{ me, loading, login, logout, can, reload: load }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
