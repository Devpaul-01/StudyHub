// Socket.IO client is self-hosted (static/js/vendor) instead of imported
// from a public CDN: no third-party script runs with the user's session and
// no integrity-less remote import is needed.
import { io } from "../vendor/socket.io.esm.min.js";

// WebSocket only (TH-13). The default polling-first handshake keeps an
// Engine.IO session in ONE server process, so with more than one worker or
// instance it needs sticky routing at the load balancer; a plain WebSocket is
// a single TCP connection and does not. Set window.SOCKET_TRANSPORTS (for
// example ['polling', 'websocket']) before this module loads to override.
export const socket = io({
  auth:                 {},
  transports:           (typeof window !== 'undefined' && window.SOCKET_TRANSPORTS) || ['websocket'],
  reconnection:         true,
  // Never give up: a closed laptop, a mobile network drop or a deploy used
  // to exhaust the old 10 attempts and leave messaging dead until a manual
  // refresh. Back off from 1s up to 30s with jitter so a restarted server
  // is not hit by every client at once.
  reconnectionAttempts: Infinity,
  reconnectionDelay:    1000,
  reconnectionDelayMax: 30000,
  randomizationFactor:  0.5,
});
