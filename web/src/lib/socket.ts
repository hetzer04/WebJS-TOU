import { io, Socket } from 'socket.io-client';

export type SocketConnectionState = 'disconnected' | 'connecting' | 'connected';

export interface RealtimeEvent {
  type: 'submission.created' | 'grade.changed' | 'membership.revoked' | 'reconnected';
  submissionId?: string;
  assignmentId?: string;
  courseId?: string;
  versionNumber?: number;
  isLate?: boolean;
  score?: number;
  timestamp: string;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

let socketInstance: Socket | null = null;
let connectionState: SocketConnectionState = 'disconnected';
let hadInitialConnect = false;

const stateListeners = new Set<() => void>();
const eventListeners = new Set<(event: RealtimeEvent) => void>();

function setConnectionState(next: SocketConnectionState) {
  if (connectionState !== next) {
    connectionState = next;
    for (const listener of stateListeners) {
      listener();
    }
  }
}

function emitRealtimeEvent(ev: RealtimeEvent) {
  for (const listener of eventListeners) {
    listener(ev);
  }
}

export function connectRealtimeSocket(token: string): void {
  disconnectRealtimeSocket();
  hadInitialConnect = false;
  setConnectionState('connecting');

  const sock = io(API_BASE_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  });

  sock.on('connect', () => {
    const isReconnect = hadInitialConnect;
    hadInitialConnect = true;
    setConnectionState('connected');
    if (isReconnect) {
      // Раздел 9.2: после reconnect перечитывать актуальный снимок через REST API
      emitRealtimeEvent({
        type: 'reconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  sock.on('disconnect', () => {
    setConnectionState('disconnected');
  });

  sock.on('connect_error', () => {
    setConnectionState('disconnected');
  });

  sock.on('submission.created', (payload: RealtimeEvent) => {
    emitRealtimeEvent({ ...payload, type: 'submission.created' });
  });

  sock.on('grade.changed', (payload: RealtimeEvent) => {
    emitRealtimeEvent({ ...payload, type: 'grade.changed' });
  });

  sock.on('membership.revoked', (payload: RealtimeEvent) => {
    emitRealtimeEvent({ ...payload, type: 'membership.revoked' });
  });

  socketInstance = sock;
}

export function subscribeSocketCourseRoom(courseId: string): void {
  if (socketInstance && socketInstance.connected) {
    socketInstance.emit('course:subscribe', { courseId });
  }
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
  hadInitialConnect = false;
  setConnectionState('disconnected');
}

export function subscribeSocketState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export function getSocketStateSnapshot(): SocketConnectionState {
  return connectionState;
}

export function onRealtimeEvent(
  listener: (event: RealtimeEvent) => void,
): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}
