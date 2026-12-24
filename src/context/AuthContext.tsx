import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { fetchHealth, fetchWorkspaceProfile } from '../lib/api';
import type { AppConfigDoc, HealthInfo, UserProfile } from '../lib/types';

interface AuthContextValue {
  profile: UserProfile | null;
  appConfig: AppConfigDoc | null;
  health: HealthInfo | null;
  ready: boolean;
  refreshProfile: () => Promise<void>;
  setProfile: (p: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfigDoc | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [ready, setReady] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [h, ws] = await Promise.all([fetchHealth(), fetchWorkspaceProfile()]);
      setHealth(h);
      setProfile(ws.profile);
      setAppConfig(ws.appConfig);
    } catch (err) {
      console.error('Failed to bootstrap workspace:', err);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const refreshProfile = useCallback(async () => {
    try {
      const ws = await fetchWorkspaceProfile();
      setProfile(ws.profile);
      setAppConfig(ws.appConfig);
    } catch {
      // keep existing state
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        profile,
        appConfig,
        health,
        ready,
        refreshProfile,
        setProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
