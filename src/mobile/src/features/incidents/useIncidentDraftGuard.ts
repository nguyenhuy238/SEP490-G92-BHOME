import { useCallback, useLayoutEffect, useRef } from 'react';
import { useFocusEffect, usePreventRemove } from 'expo-router';
import { useWorkspace } from '../workspace/WorkspaceProvider';

// Keep report drafts in memory only; never persist private photos or incident descriptions.
export function useIncidentDraftGuard(dirty: boolean, onDiscard?: () => void) {
  const { registerExitGuard, requestNavigation } = useWorkspace();
  const dirtyRef = useRef(dirty);
  const discardRef = useRef(onDiscard);
  useLayoutEffect(() => {
    dirtyRef.current = dirty;
    discardRef.current = onDiscard;
  }, [dirty, onDiscard]);
  const disablePrevention = usePreventRemove(dirty, ({ repeat }) => {
    if (requestNavigation) requestNavigation(repeat);
    else repeat();
  });
  const allowExit = useCallback(() => {
    dirtyRef.current = false;
    disablePrevention?.();
  }, [disablePrevention]);
  useFocusEffect(
    useCallback(() => {
      if (!dirty || !registerExitGuard) return;
      return registerExitGuard(
        () => dirtyRef.current,
        () => {
          allowExit();
          discardRef.current?.();
        },
        false,
        'incident',
      );
    }, [dirty, registerExitGuard, allowExit]),
  );
  return allowExit;
}
