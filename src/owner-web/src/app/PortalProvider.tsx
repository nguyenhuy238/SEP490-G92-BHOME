import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth, type Session } from '../../../../packages/client-core/src/auth';
import { Alert, Snackbar } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createPortalRepository } from '../services/repositories/portalRepository';
import { isMockMode } from '../services/config';
import type { PortalRepository } from '../types/portal';
import {
  PublicContentSession,
  PublicContentSessionContext,
} from '../features/public-content/publicContentSession';

interface PortalContextValue {
  repository: PortalRepository;
  locationId: string;
  setLocationId: (id: string) => void;
  search: string;
  setSearch: (search: string) => void;
  notify: (message: string, error?: boolean) => void;
}
const PortalContext = createContext<PortalContextValue | null>(null);
export function PortalProvider({ children }: { children: ReactNode }) {
  return isMockMode ? (
    <PortalScope>{children}</PortalScope>
  ) : (
    <AuthenticatedPortalScope>{children}</AuthenticatedPortalScope>
  );
}
function scopeKey(session: Session | null) {
  return JSON.stringify([session?.userId, session?.sessionId, [...(session?.roles ?? [])].sort()]);
}
function AuthenticatedPortalScope({ children }: { children: ReactNode }) {
  const { session, client } = useAuth();
  const scope = scopeKey(session);
  return (
    <PortalScope
      key={scope}
      isCurrent={() => scopeKey(client ? client.session : session) === scope}
    >
      {children}
    </PortalScope>
  );
}
function PortalScope({ children, isCurrent }: { children: ReactNode; isCurrent?: () => boolean }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            staleTime: 10000,
            // The Owner uses a localhost API through the Vite proxy. The OS/browser
            // can report `offline` while localhost still works; React Query's
            // default online-only mode would silently pause all first loads.
            networkMode: 'always',
          },
        },
      }),
  );
  useEffect(() => () => queryClient.clear(), [queryClient]);
  const [publicContentSession] = useState(() => new PublicContentSession(isCurrent));
  useEffect(() => {
    function guard(event: BeforeUnloadEvent) {
      if (!publicContentSession.hasPendingWork()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [publicContentSession]);
  const [locationId, setLocationId] = useState('all');
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState({ message: '', error: false });
  const [repository] = useState(() => createPortalRepository(isMockMode));
  const value = useMemo(
    () => ({
      repository,
      locationId,
      setLocationId,
      search,
      setSearch,
      notify: (message: string, error = false) => setToast({ message, error }),
    }),
    [repository, locationId, search],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <PortalContext.Provider value={value}>
        <PublicContentSessionContext.Provider value={publicContentSession}>
          {children}
        </PublicContentSessionContext.Provider>
        <Snackbar
          open={!!toast.message}
          autoHideDuration={5000}
          onClose={() => setToast({ ...toast, message: '' })}
        >
          <Alert
            severity={toast.error ? 'error' : 'success'}
            onClose={() => setToast({ ...toast, message: '' })}
          >
            {toast.message}
          </Alert>
        </Snackbar>
      </PortalContext.Provider>
    </QueryClientProvider>
  );
}
// Kept beside the provider so all feature hooks use the same scoped repository instance.
// eslint-disable-next-line react-refresh/only-export-components
export function usePortal() {
  const context = useContext(PortalContext);
  if (!context) throw new Error('PortalProvider is required.');
  return context;
}
