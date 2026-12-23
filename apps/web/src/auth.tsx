import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { pushOnLogout } from './push';
import { api, ApiError, getToken, setToken } from './api';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions: string[];
  /** Ainda usa a senha criada pelo administrador. */
  mustChangePassword?: boolean;
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /** Primeiro acesso: troca a senha recebida do administrador (`current` vazio = a que acabou de digitar no login). */
  createPassword: (next: string, current?: string) => Promise<void>;
  /** A senha recebida acabou de ser digitada no login: não precisa pedir de novo. */
  knowsPassword: boolean;
  logout: () => void;
  can: (p: string) => boolean;
  reload: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  // Só na memória e só até a pessoa criar a própria senha.
  const typed = useRef('');

  const load = useCallback(async () => {
    if (!getToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      const m = await api.get<Me>('/auth/me');
      if (!m.mustChangePassword) typed.current = '';
      setMe(m);
    } catch (e) {
      // Só volta para o login se a sessão acabou (401); internet caindo não tira quem já entrou.
      if (e instanceof ApiError && e.status === 401) setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const onLogout = () => setMe(null);
    // Vários pedidos podem ser recusados juntos: recarrega o usuário uma vez só.
    let reloading = false;
    const onPending = () => {
      if (reloading) return;
      reloading = true;
      void load().finally(() => { reloading = false; });
    };
    window.addEventListener('pm-logout', onLogout);
    window.addEventListener('pm-criar-senha', onPending);
    return () => {
      window.removeEventListener('pm-logout', onLogout);
      window.removeEventListener('pm-criar-senha', onPending);
    };
  }, [load]);

  const login = async (email: string, password: string) => {
    const { token } = await api.post<{ token: string }>('/auth/login', { email, password });
    setToken(token);
    typed.current = password;
    await load();
  };
  const createPassword = async (next: string, current?: string) => {
    await api.post('/auth/criar-senha', { currentPassword: current || typed.current, newPassword: next });
    await load();
  };
  const logout = () => {
    typed.current = '';
    // Este aparelho para de receber os avisos de quem saiu (precisa do login para avisar o servidor).
    void pushOnLogout().finally(() => {
      setToken(null);
      setMe(null);
    });
  };
  // Antes de criar a própria senha nada é liberado: sem isso os contadores do menu pediam dados, eram recusados,
  // recarregavam o usuário e pediam de novo sem parar (a tela piscava).
  const can = (p: string) => !!me && !me.mustChangePassword && me.permissions.includes(p);

  return <Ctx.Provider value={{ me, loading, login, createPassword, knowsPassword: !!typed.current, logout, can, reload: load }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
