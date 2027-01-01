import * as React from 'react';
import { createMessagePoller } from './messageChat';

export const useMessagePolling = (
  refresh: () => void | Promise<void>,
  intervalMs: number,
  enabled = true,
) => {
  const refreshRef = React.useRef(refresh);
  React.useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  React.useEffect(() => {
    if (!enabled) return;
    const poller = createMessagePoller({
      refresh: () => refreshRef.current(),
      intervalMs,
    });
    return () => poller.stop();
  }, [intervalMs, enabled]);
};
