import { createContext, useContext } from 'react';

export type SocketState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface SocketContextValue {
  state: SocketState;
  subscribeIncident: (incidentId: string) => () => void;
  /** Latest aria-live announcement. */
  announcement: { id: number; message: string; urgent: boolean } | null;
}

export const SocketContext = createContext<SocketContextValue>({
  state: 'idle',
  subscribeIncident: () => () => {},
  announcement: null,
});

export function useSocket(): SocketContextValue {
  return useContext(SocketContext);
}
