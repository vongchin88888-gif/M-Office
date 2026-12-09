'use client';

import * as React from 'react';
import { getDictionary } from '@moffice/config';
import type { AuthenticatedUserProfile, Locale } from '@moffice/types';
import { authApi, essApi } from '@/lib/api';

interface AppContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  darkMode: boolean;
  setDarkMode: (next: boolean) => void;
  toggleDarkMode: () => void;
  t: ReturnType<typeof getDictionary>;
  user: AuthenticatedUserProfile | null;
  authLoading: boolean;
  refreshSessionUser: () => Promise<void>;
  setAuthenticatedUser: (user: AuthenticatedUserProfile | null) => void;
  signOut: () => Promise<void>;
  hasPermission: (code: string) => boolean;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function AppContextProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>('lo');
  const [darkMode, setDarkModeState] = React.useState(false);
  const [user, setUser] = React.useState<AuthenticatedUserProfile | null>(null);
  const [authLoading, setAuthLoading] = React.useState(true);

  React.useEffect(() => {
    const savedLocale = window.localStorage.getItem('moffice_locale');
    if (savedLocale === 'lo' || savedLocale === 'en') {
      setLocaleState(savedLocale);
    }
    const savedTheme = window.localStorage.getItem('moffice_theme');
    if (savedTheme === 'dark') {
      setDarkModeState(true);
    }
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = locale;
    window.localStorage.setItem('moffice_locale', locale);
  }, [locale]);

  React.useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    window.localStorage.setItem('moffice_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const refreshSessionUser = React.useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await authApi.me();
      setUser(res.data);
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshSessionUser();
  }, [refreshSessionUser]);

  React.useEffect(() => {
    if (!user) return;
    let active = true;
    void essApi
      .getPreferences()
      .then((res) => {
        if (!active) return;
        const p = res.data;
        if (p.preferredLocale === 'lo' || p.preferredLocale === 'en') {
          setLocaleState(p.preferredLocale);
        }
        setDarkModeState(p.preferredTheme === 'dark');
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user]);

  const setLocale = React.useCallback(
    (next: Locale) => {
      setLocaleState(next);
      if (user) {
        void essApi.updatePreferences({ preferredLocale: next }).catch(() => undefined);
      }
    },
    [user],
  );

  const toggleLocale = React.useCallback(() => {
    setLocaleState((prev) => {
      const next = prev === 'lo' ? 'en' : 'lo';
      if (user) {
        void essApi.updatePreferences({ preferredLocale: next }).catch(() => undefined);
      }
      return next;
    });
  }, [user]);

  const setDarkMode = React.useCallback(
    (next: boolean) => {
      setDarkModeState(next);
      if (user) {
        void essApi
          .updatePreferences({ preferredTheme: next ? 'dark' : 'light' })
          .catch(() => undefined);
      }
    },
    [user],
  );

  const toggleDarkMode = React.useCallback(() => {
    setDarkModeState((prev) => {
      const next = !prev;
      if (user) {
        void essApi
          .updatePreferences({ preferredTheme: next ? 'dark' : 'light' })
          .catch(() => undefined);
      }
      return next;
    });
  }, [user]);

  const signOut = React.useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Clear local user state even if session already expired
    } finally {
      setUser(null);
    }
  }, []);

  const hasPermission = React.useCallback(
    (code: string) => Boolean(user?.permissions.some((p) => p.code === code)),
    [user],
  );

  const t = React.useMemo(() => getDictionary(locale), [locale]);

  const value = React.useMemo<AppContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      darkMode,
      setDarkMode,
      toggleDarkMode,
      t,
      user,
      authLoading,
      refreshSessionUser,
      setAuthenticatedUser: setUser,
      signOut,
      hasPermission,
    }),
    [
      locale,
      setLocale,
      toggleLocale,
      darkMode,
      setDarkMode,
      toggleDarkMode,
      t,
      user,
      authLoading,
      refreshSessionUser,
      signOut,
      hasPermission,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext() {
  const ctx = React.useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside AppContextProvider');
  return ctx;
}
