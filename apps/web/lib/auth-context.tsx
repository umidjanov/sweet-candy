'use client';

import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { apiClient } from './api';

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  role: 'CUSTOMER' | 'SELLER' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED';
  mustChangePassword?: boolean;
  telegramConnected?: boolean;
  sellerProfile?: {
    id: string;
    storeName: string;
    slug: string;
    description: string;
    address: string;
    city: string;
    serviceArea: string;
    publicPhone?: string;
    approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
    telegramConnected: boolean;
    ratingAverage: number;
    ratingCount: number;
    logoUrl?: string;
  };
}

export interface CustomerRegisterData {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  password: string;
  confirmPassword: string;
}

export interface SellerRegisterData extends CustomerRegisterData {
  storeName: string;
  description: string;
  address: string;
  city?: string;
  serviceArea: string;
  publicPhone?: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isCustomer: boolean;
  isSeller: boolean;
  isAdmin: boolean;
  login: (phone: string, pass: string) => Promise<User>;
  registerCustomer: (data: CustomerRegisterData) => Promise<User>;
  registerSeller: (data: SellerRegisterData) => Promise<User>;
  completeAuthSession: (user: User, accessToken: string) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;

function getTelegramInitData(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const initData = window.Telegram?.WebApp?.initData;
  return initData && initData.length > 0 ? initData : undefined;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const completeAuthSession = useCallback((nextUser: User, accessToken: string) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('sweetmarket_access_token', accessToken);
      localStorage.setItem('sweetmarket_login_time', Date.now().toString());
    }
    setUser(nextUser);
  }, []);

  const trySilentRefreshOrTelegramAuth = useCallback(async (): Promise<boolean> => {
    try {
      const refreshed = await apiClient<{ accessToken: string }>('/auth/refresh', {
        method: 'POST',
      });
      if (refreshed?.accessToken) {
        localStorage.setItem('sweetmarket_access_token', refreshed.accessToken);
        localStorage.setItem('sweetmarket_login_time', Date.now().toString());
        const userData = await apiClient<User>('/auth/me');
        setUser(userData);
        return true;
      }
    } catch {
      // Fallback to Telegram WebApp initData if inside Telegram
    }

    const initData = getTelegramInitData();
    if (initData) {
      try {
        const tgRes = await apiClient<{
          needsRegistration: boolean;
          user?: User;
          accessToken?: string;
        }>('/auth/telegram-webapp', {
          method: 'POST',
          body: JSON.stringify({ initData }),
        });
        if (!tgRes.needsRegistration && tgRes.user && tgRes.accessToken) {
          completeAuthSession(tgRes.user, tgRes.accessToken);
          return true;
        }
      } catch {
        // Ignore if Telegram user hasn't registered yet
      }
    }

    return false;
  }, [completeAuthSession]);

  const checkSessionExpiry = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    const loginTimeStr = localStorage.getItem('sweetmarket_login_time');
    const token = localStorage.getItem('sweetmarket_access_token');

    if (token && loginTimeStr) {
      const elapsed = Date.now() - parseInt(loginTimeStr, 10);
      if (elapsed >= FOUR_HOURS_MS) {
        const renewed = await trySilentRefreshOrTelegramAuth();
        if (renewed) return false;

        localStorage.removeItem('sweetmarket_access_token');
        localStorage.removeItem('sweetmarket_login_time');
        setUser(null);
        if (!window.location.pathname.startsWith('/login')) {
          window.location.href = '/login?expired=1';
        }
        return true;
      }
    }
    return false;
  }, [trySilentRefreshOrTelegramAuth]);

  const refreshUser = useCallback(async () => {
    try {
      if (await checkSessionExpiry()) {
        setIsLoading(false);
        return;
      }

      const token = localStorage.getItem('sweetmarket_access_token');
      if (!token) {
        // Inside Telegram Mini App: seamlessly log in if this Telegram account is already linked
        const initData = getTelegramInitData();
        if (initData && !sessionStorage.getItem('sweetmarket_tg_auto_checked')) {
          sessionStorage.setItem('sweetmarket_tg_auto_checked', '1');
          try {
            const tgRes = await apiClient<{
              needsRegistration: boolean;
              user?: User;
              accessToken?: string;
            }>('/auth/telegram-webapp', {
              method: 'POST',
              body: JSON.stringify({ initData }),
            });
            if (!tgRes.needsRegistration && tgRes.user && tgRes.accessToken) {
              completeAuthSession(tgRes.user, tgRes.accessToken);
              setIsLoading(false);
              return;
            }
          } catch {
            // Continue as guest if not yet registered
          }
        }
        setUser(null);
        setIsLoading(false);
        return;
      }

      const userData = await apiClient<User>('/auth/me');
      setUser(userData);
    } catch {
      const renewed = await trySilentRefreshOrTelegramAuth();
      if (!renewed) {
        localStorage.removeItem('sweetmarket_access_token');
        localStorage.removeItem('sweetmarket_login_time');
        setUser(null);
      }
    } finally {
      setIsLoading(false);
    }
  }, [checkSessionExpiry, completeAuthSession, trySilentRefreshOrTelegramAuth]);

  useEffect(() => {
    refreshUser();

    const interval = setInterval(() => {
      void checkSessionExpiry();
    }, 30000);

    return () => clearInterval(interval);
  }, [refreshUser, checkSessionExpiry]);

  // Automatically link logged-in user's Telegram Chat ID when inside Telegram Mini App
  useEffect(() => {
    if (!user || user.telegramConnected || typeof window === 'undefined') return;
    const initData = getTelegramInitData();
    if (!initData) return;

    const linkedKey = `sweetmarket_tg_linked_${user.id}`;
    if (sessionStorage.getItem(linkedKey)) return;
    sessionStorage.setItem(linkedKey, '1');

    apiClient<{ connected: boolean }>('/telegram/customer-link-webapp', {
      method: 'POST',
      body: JSON.stringify({ initData }),
    })
      .then((res) => {
        if (res?.connected) {
          setUser((prev) => (prev ? { ...prev, telegramConnected: true } : prev));
        }
      })
      .catch(() => {
        sessionStorage.removeItem(linkedKey);
      });
  }, [user]);

  const login = async (phone: string, pass: string) => {
    const res = await apiClient<{ user: User; accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        phone,
        password: pass,
        telegramInitData: getTelegramInitData(),
      }),
    });

    completeAuthSession(res.user, res.accessToken);
    return res.user;
  };

  const registerCustomer = async (data: CustomerRegisterData) => {
    const res = await apiClient<{ user: User; accessToken: string }>('/auth/register/customer', {
      method: 'POST',
      body: JSON.stringify({
        ...data,
        telegramInitData: getTelegramInitData(),
      }),
    });

    completeAuthSession(res.user, res.accessToken);
    return res.user;
  };

  const registerSeller = async (data: SellerRegisterData) => {
    const res = await apiClient<{ user: User; accessToken: string }>('/auth/register/seller', {
      method: 'POST',
      body: JSON.stringify({
        ...data,
        telegramInitData: getTelegramInitData(),
      }),
    });

    completeAuthSession(res.user, res.accessToken);
    return res.user;
  };

  const logout = async () => {
    try {
      await apiClient('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore
    } finally {
      localStorage.removeItem('sweetmarket_access_token');
      localStorage.removeItem('sweetmarket_login_time');
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('sweetmarket_tg_auto_checked', '1');
      }
      setUser(null);
      window.location.href = '/login';
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        isCustomer: user?.role === 'CUSTOMER',
        isSeller: user?.role === 'SELLER',
        isAdmin: user?.role === 'ADMIN',
        login,
        registerCustomer,
        registerSeller,
        completeAuthSession,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
