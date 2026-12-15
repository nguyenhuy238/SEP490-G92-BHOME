import { useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../../packages/client-core/src/auth';
import { ApiError, createApiClient } from '../../../../../packages/client-core/src/api';
import { ownerError } from '../../hooks/useOwnerWorkspace';
import { useMeterApi } from '../meters/useMeterApi';
import { apiBaseUrl } from '../../services/config';
import type { PublicContentSession } from './publicContentSession';

// Keep mutation locks and uncertain idempotency keys while the editor is away.
// The live client must never replay an old session's request under a new token.
export function usePublicContentAction(session: PublicContentSession, key: string) {
  const cache = useQueryClient();
  const { client } = useAuth();
  const { request: fallbackRequest } = useMeterApi();
  const [action] = useState(() => session.action(key));
  const { busy, error, notice } = useSyncExternalStore(
    action.state.subscribe,
    action.state.getSnapshot,
  );
  const assertCurrent = () => {
    if (!session.isCurrent()) throw new ApiError(401);
  };
  const scopedRequest = client
    ? createApiClient(
        apiBaseUrl,
        () => {
          assertCurrent();
          return client.session?.accessToken;
        },
        () => {
          if (session.isCurrent()) client.clear();
        },
        async () => {
          assertCurrent();
          const token = await client.refresh();
          assertCurrent();
          return token;
        },
      )
    : fallbackRequest;
  function request<T>(path: string, init?: RequestInit, responseType?: 'json' | 'blob' | 'bytes') {
    assertCurrent();
    return scopedRequest<T>(path, init, responseType);
  }
  async function run(work: () => Promise<unknown>, message = 'Đã lưu thay đổi trên máy chủ.') {
    if (!session.isCurrent() || action.state.getSnapshot().busy) return false;
    action.state.set({ busy: true, error: '', notice: '' });
    try {
      await work();
      assertCurrent();
      await cache.invalidateQueries({ queryKey: ['owner-workspace'] });
      assertCurrent();
      for (const fingerprint of action.completed) action.keys.delete(fingerprint);
      action.completed.clear();
      action.state.set({ busy: true, error: '', notice: message });
      return true;
    } catch (e) {
      action.state.set({ busy: true, error: ownerError(e), notice: '' });
      return false;
    } finally {
      action.state.set((current) => ({ ...current, busy: false }));
    }
  }
  function command<T>(path: string, method: string, body?: unknown) {
    const fingerprint = JSON.stringify([path, method, body]);
    let id = action.keys.get(fingerprint);
    if (!id) {
      id = crypto.randomUUID();
      action.keys.set(fingerprint, id);
    }
    return request<T>(path, {
      method,
      headers: { 'Idempotency-Key': id },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).then((result) => {
      assertCurrent();
      action.completed.add(fingerprint);
      return result;
    });
  }
  return { busy, error, notice, run, command, request };
}
