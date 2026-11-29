"""
Message-Only WebSocket Manager - PRODUCTION
Handles real-time messaging events (NO THREADS)

Features:
- Real-time message delivery
- Typing indicators with auto-expiration
- Online/offline status
- Read receipts
- Message reactions
- Reconnection handling
- Rate limiting removed (as requested)

HORIZONTAL SCALING (see 01-DESIGN-horizontal-scaling.md §6):
This is the file that owns SocketIO(...) construction, so it's the one
place `message_queue=` gets wired in — every socketio.emit(..., room=X)
call anywhere in this file OR websocket_threads.py (which reuses this same
socketio instance via init_socketio) becomes cross-instance-correct once
that parameter is set, with zero changes needed at any individual emit
call site.

self.online_users / self.socket_to_user are REPURPOSED, not removed: they
remain exactly as before for this file's own process-local bookkeeping
(Socket.IO event handlers still need a fast local sid->user_id lookup
every single event, and that lookup is legitimately process-local — it
answers "which user does THIS socket, connected to ME, belong to", never
a cross-instance question). What changed is that they are no longer the
SOURCE OF TRUTH for "is this user online from ANYONE's perspective" — that
question now goes through services.presence_service, which is backed by
Redis and correct regardless of which instance holds the relevant socket.
See presence_service.py's module docstring for the full design.
"""

from flask_socketio import emit, join_room, leave_room
from flask import request, current_app
from datetime import datetime, timezone
import jwt
import logging
import time
import os
import socket as _hostsocket
import threading
import uuid
from models import User, Message, Connection, MessageReaction, ThreadMember, ThreadMessage
from extensions import db
from sqlalchemy import or_, and_
from sqlalchemy.exc import IntegrityError
from services.websocket_config import ALLOWED_REACTIONS
from services import direct_message_service as dms
from services.message_serializer import build_reactions_map, serialize_message
from services.message_validation import (
    MessageValidationError,
    validate_body,
    validate_client_temp_id,
    validate_resources,
)

# H-10 fix: the typing-indicator tracker used to be a hand-rolled, unlocked
# class defined right here. Under async_mode='threading' that dict was being
# mutated from multiple real OS threads with no synchronization at all — a
# genuine data race. services.websocket_rate_limiter already ships a
# thread-safe (lock-protected) TypingStatusManager that does the same job;
# we use that single, shared implementation instead of maintaining a second,
# unsynchronized copy here.
#
# TypingStatusManager stays process-local by design (design doc §2/§6.1) —
# not touched by the horizontal-scaling refactor.
from services.websocket_rate_limiter import RedisFixedWindowLimiter, TypingStatusManager

# Plan §4.7/§5.4/§17.6: unread-message-count Redis counter, incremented at
# the message-creation funnel point (handle_send_message below) via a
# native atomic INCR — never a read-modify-write, per plan §7.1's
# concurrent-notify()-calls reasoning, which applies identically here.
from services import counter_cache_service

# Horizontal scaling: distributed presence (design doc §6.3), backed by
# Redis, correct across however many instances are running.
from services import presence_service

logger = logging.getLogger(__name__)

# Unique per-process identity, used only for presence log lines/debugging
# ("which instance actually holds this socket") — never parsed or relied
# on for correctness anywhere; purely diagnostic, per the observability
# requirement in the design doc's §12 audit checklist.
_INSTANCE_ID = f"{_hostsocket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"

# How often each process re-touches (EXPIRE-refreshes) the Redis presence
# TTL for every socket it currently holds locally. Well inside
# presence_service.PRESENCE_TTL_SECONDS (120s) so a live connection's
# presence key never approaches expiry regardless of client-side ping
# behavior — see design doc §6.3 for why this doesn't depend on an
# unconfirmed frontend heartbeat loop.
_PRESENCE_TOUCH_INTERVAL_SECONDS = 45

# ============================================================================
# MESSAGE WEBSOCKET MANAGER
# ============================================================================

def _utcnow() -> datetime:
    """Naive UTC now, matching how the messages table stores timestamps."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


MAX_MARK_READ_IDS = 200

# Per-user fixed-window limits for direct-message socket events:
# {action: (max events, window seconds)}. Backed by Redis so the budget is
# shared across instances (fails open if Redis is down, like the thread
# limiter). Override per deployment with app.config['DM_WS_RATE_LIMITS'].
DM_WS_RATE_LIMITS = {
    'send_message': (30, 60),
    'typing': (120, 60),
    'mark_read': (60, 60),
    'reaction': (60, 60),
    'delete': (30, 60),
    'sync_state': (10, 60),
}

# Largest inbound Socket.IO packet accepted. Message payloads are small JSON
# (attachments are Cloudinary URLs, not bytes); the library default is 1 MB.
DM_WS_MAX_BUFFER_BYTES = 100_000


def _as_int(value):
    """int for ints / digit strings, otherwise None (bool is not an id)."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


class MessageWebSocketManager:
    """
    Production WebSocket manager for messaging ONLY
    Thread system is completely separate
    """
    
    def __init__(self):
        self.socketio = None
        # PROCESS-LOCAL ONLY (see module docstring): fast per-event sid->
        # user_id lookup for handlers running on THIS instance. No longer
        # the cross-instance source of truth for "is user X online" —
        # that's services.presence_service (Redis-backed). Every socket
        # this process holds is also registered in Redis via
        # presence_service.register_connection at the same point these
        # dicts are updated, so the two never drift for a socket this
        # process actually owns.
        self.online_users = {}      # {user_id: [socket_ids]}
        self.socket_to_user = {}    # {socket_id: user_id}
        self.typing_manager = TypingStatusManager(timeout=3)
        self._presence_touch_timer = None
        # {(low_id, high_id): (monotonic_ts, connected)} - see are_connected()
        self._connection_cache = {}
        self._dm_rate_limiter = RedisFixedWindowLimiter(key_prefix="sh:1:ws:dmrate")
    
    def init_app(self, app):
        """Initialize SocketIO with Flask app"""
        from flask_socketio import SocketIO

        # Horizontal scaling (design doc §6.1): message_queue is what makes
        # every socketio.emit(..., room=X) call in this file AND
        # websocket_threads.py (same socketio instance, reused via
        # init_socketio) reach clients connected to OTHER instances. This
        # is Flask-SocketIO/python-socketio's own built-in Redis-backed
        # cross-instance mechanism (per the task's explicit preference for
        # "the mechanism already supported by the WebSocket
        # framework/library" over hand-rolling pub/sub) — no call-site
        # changes needed anywhere emit()/join_room() is already used.
        #
        # Reuses extensions.redis_client's URL rather than introducing a
        # second Redis connection string, so this stays consistent with
        # the "one Redis, logically namespaced" approach config.py's
        # ProductionConfig already documents for rate limiting.
        redis_url = app.config.get("REDIS_URL")
        socketio_kwargs = dict(
            cors_allowed_origins="*",
            max_http_buffer_size=DM_WS_MAX_BUFFER_BYTES,
            async_mode='threading',  # was 'threading' — must match your server
            logger=True,
            engineio_logger=False,
        )
        if redis_url:
            socketio_kwargs["message_queue"] = redis_url
            # Explicit channel name so this app's Pub/Sub traffic is
            # namespaced and can't collide with any other application
            # sharing the same Redis instance — mirrors this codebase's
            # existing "sh:{version}:..." key-prefix convention (see
            # cache_service.py) applied to a channel name instead of a key.
            socketio_kwargs["channel"] = "sh:1:ws:mq"
            logger.info(
                "[WS_MESSAGE_QUEUE_ENABLED] channel=sh:1:ws:mq instance=%s — "
                "cross-instance broadcast active",
                _INSTANCE_ID,
            )
        else:
            # Deliberately NOT silent: if this fires in a multi-instance
            # deployment, cross-instance events simply won't arrive, and
            # that failure mode should have an obvious, greppable cause
            # rather than looking like a mystery WebSocket bug. Single-
            # instance/dev deployments are unaffected either way.
            logger.warning(
                "[WS_MESSAGE_QUEUE_DISABLED] REDIS_URL not set in app.config — "
                "WebSocket events will NOT cross application instances. "
                "This is fine for a single-instance deployment; set REDIS_URL "
                "before scaling to multiple instances."
            )

        self.socketio = SocketIO(app, **socketio_kwargs)
        self.register_handlers()
        self._start_presence_touch_loop()
        return self.socketio

    # ========================================================================
    # PRESENCE TTL REFRESH (horizontal scaling — design doc §6.3)
    # ========================================================================

    def _start_presence_touch_loop(self):
        """
        Periodically re-EXPIREs the Redis presence key for every socket
        this process currently holds, so a live connection's presence
        entry never approaches its TTL regardless of client-side ping
        behavior (see presence_service.PRESENCE_TTL_SECONDS's docstring
        for why this doesn't depend on an unconfirmed frontend heartbeat
        loop). Mirrors the existing threading.Timer self-rescheduling
        pattern already used elsewhere in this codebase (see
        websocket_events.py's _start_cleanup_tasks and
        TypingStatusManager's own cleanup scheduling) — not a new pattern
        introduced by this refactor.

        Iterates self.online_users, which is exactly the process-local
        "sids I hold" list this loop needs — see the class docstring for
        why that dict's role changed to this, rather than being removed.

        Deliberately logs only a debug-level summary line (count, not
        per-sid), per the "don't flood logs with normal heartbeat
        traffic" requirement — presence_service.touch_connection itself
        also only logs at DEBUG.
        """
        def touch_loop():
            try:
                sid_count = 0
                for user_id, sids in list(self.online_users.items()):
                    for sid in list(sids):
                        presence_service.touch_connection(sid)
                        sid_count += 1
                if sid_count:
                    logger.debug(
                        "[PRESENCE_TOUCH_SWEEP] instance=%s sockets_refreshed=%s",
                        _INSTANCE_ID, sid_count,
                    )
            except Exception:
                logger.warning("[PRESENCE_TOUCH_SWEEP_ERROR]", exc_info=True)
            finally:
                self._presence_touch_timer = threading.Timer(
                    _PRESENCE_TOUCH_INTERVAL_SECONDS, touch_loop
                )
                self._presence_touch_timer.daemon = True
                self._presence_touch_timer.start()

        self._presence_touch_timer = threading.Timer(
            _PRESENCE_TOUCH_INTERVAL_SECONDS, touch_loop
        )
        self._presence_touch_timer.daemon = True
        self._presence_touch_timer.start()
        logger.info(
            "[PRESENCE_TOUCH_LOOP_STARTED] instance=%s interval=%ss",
            _INSTANCE_ID, _PRESENCE_TOUCH_INTERVAL_SECONDS,
        )
    
    # ========================================================================
    # UTILITY FUNCTIONS
    # ========================================================================
    
    def create_conversation_key(self, user1_id, user2_id):
        """Create consistent conversation identifier"""
        return f"conv_{min(user1_id, user2_id)}_{max(user1_id, user2_id)}"
    
    def get_current_user(self):
        """Get user_id from current WebSocket session"""
        return self.socket_to_user.get(request.sid)
    
    def emit_error(self, message: str, code: str = None, event: str = None,
                   client_temp_id: str = None):
        """Emit a structured error to the calling client.

        ``code`` is a stable machine-readable reason, ``event`` the socket
        event that failed and ``client_temp_id`` lets the client tie the
        failure to an optimistic message.
        """
        payload = {'message': message}
        if code:
            payload['code'] = code
        if event:
            payload['event'] = event
        if client_temp_id:
            payload['client_temp_id'] = client_temp_id
        emit('error', payload)

    def emit_send_failure(self, message: str, client_temp_id: str = None,
                          code: str = 'send_failed'):
        """A send failed: tell the sender which optimistic message to mark failed."""
        emit('message_error', {
            'message': message,
            'code': code,
            'client_temp_id': client_temp_id,
        })
    
    def emit_to_user(self, user_id, event_name, data):
        """
        Emit event to specific user (all their sockets, on ANY instance).

        HORIZONTAL SCALING FIX (design doc §6.2): previously iterated
        self.online_users.get(user_id, []) and emitted to each raw sid —
        if the user's socket lived on a DIFFERENT process, that lookup
        simply found nothing and silently did nothing. No error, no log,
        just a message that never arrived. This is exactly the kind of
        bug that looks fine on one instance in dev and fails silently in
        production.

        Fixed by emitting to the room every connected socket already
        joins on connect (join_room(f"user_{user_id}") in handle_connect
        below) instead of iterating raw sids. Once message_queue is
        configured (see init_app), a room-targeted emit reaches sockets
        on every instance, not just this process's local ones — this
        one-line change is what actually makes that apply to this call
        site; message_queue alone doesn't help a call that never used a
        room in the first place.
        """
        self.socketio.emit(event_name, data, room=f"user_{user_id}")

    def emit_to_room(self, room: str, event_name: str, data: dict) -> None:
        """
        Broadcast to every socket currently in `room`, on every instance.

        Added for the Live Activity feed's global/campus-pulse broadcast
        (services/activity_service.py), which needs to reach everyone
        subscribed to a shared room rather than one specific user's
        sockets. This is the same self.socketio.emit(..., room=...)
        mechanism emit_to_user above already relies on for its
        horizontal-scaling fix — once message_queue is configured (see
        init_app), a room-targeted emit reaches sockets on every
        instance, not just this process's local ones, same as for a
        per-user room.

        Unlike emit_to_user, callers are responsible for having sockets
        actually join `room` first (see the activity_feed:subscribe /
        activity_feed:unsubscribe handlers in register_handlers below) —
        there's no implicit per-user room to fall back on here, since a
        broadcast room's membership is opt-in, not automatic on connect.
        """
        self.socketio.emit(event_name, data, room=room)

    def disconnect_user(self, user_id):
        """
        Document 3 §1.5: force-close every socket tracked for `user_id`.

        Called from auth.py::logout after clearing cookies — a small,
        deliberate addition since access_token is now the WebSocket
        credential too (once ACCESS_TOKEN_HTTPONLY is on), so logout
        should proactively end any live WebSocket session rather than
        leaving it connected until it naturally times out or the next
        reconnect attempt fails. Previously, logout didn't touch
        WebSocket state at all.

        Uses flask_socketio's disconnect(sid=...) — safe to call even if
        the manager has no socketio instance yet (e.g. during tests) or
        the user has no open sockets (silently a no-op).
        """
        if not self.socketio:
            return

        # Sockets held by THIS process plus every socket the distributed
        # presence store knows for the user. With message_queue configured,
        # python-socketio publishes the disconnect to all instances, so a
        # logout handled by instance A also ends the socket living on
        # instance B (audit AUD-15).
        socket_ids = set(self.online_users.get(user_id, []))
        socket_ids |= presence_service.get_user_sids(user_id)

        for socket_id in socket_ids:
            try:
                self.socketio.server.disconnect(socket_id, namespace='/')
            except Exception:
                pass

    def shutdown(self):
        """
        Stop the presence-touch background timer cleanly. Not wired into
        any automatic app-teardown hook — Flask has no single canonical
        "app is shutting down" signal across every deployment shape this
        app might run under (dev server, Gunicorn worker recycle, etc.) —
        but exposed for anything that wants a clean stop (e.g. tests that
        construct multiple manager instances in one process would
        otherwise accumulate orphaned Timer threads). daemon=True on the
        Timer already ensures it doesn't block process exit even if this
        is never called, matching the existing daemon-thread pattern this
        codebase already uses elsewhere (see the AI background threads in
        websocket_threads.py, all of which are daemon=True with no
        explicit join/shutdown path either).
        """
        if self._presence_touch_timer:
            self._presence_touch_timer.cancel()
            self._presence_touch_timer = None
    
    def _rate_limited(self, user_id: int, action: str, *, event: str,
                      client_temp_id: str = None, quiet: bool = False) -> bool:
        """True (after telling the client) when ``user_id`` exceeded the budget
        for ``action``. ``quiet`` drops the event silently (typing)."""
        limits = current_app.config.get('DM_WS_RATE_LIMITS') or DM_WS_RATE_LIMITS
        limit, window = limits.get(action, DM_WS_RATE_LIMITS[action])
        allowed, _remaining = self._dm_rate_limiter.check_rate_limit(
            f"{action}:{user_id}", limit, window)
        if allowed:
            return False
        if not quiet:
            if event == 'send_message':
                self.emit_send_failure('You are sending messages too fast. Please slow down.',
                                       client_temp_id, 'rate_limited')
            else:
                self.emit_error('Too many requests. Please slow down.',
                                code='rate_limited', event=event)
        return True

    # ------------------------------------------------------------------
    # Authorisation helpers
    # ------------------------------------------------------------------

    _CONNECTION_CACHE_TTL_SECONDS = 30

    def are_connected(self, user_a: int, user_b: int) -> bool:
        """True when the two users have an accepted (not blocked) connection.

        Typing indicators fire per keystroke, so a positive/negative answer
        is cached briefly per process. A block therefore takes effect for
        typing within ~30s; sends and reactions use ``_connected_uncached``
        and see it immediately.
        """
        key = (min(user_a, user_b), max(user_a, user_b))
        cache = self._connection_cache
        now = time.monotonic()
        hit = cache.get(key)
        if hit and now - hit[0] < self._CONNECTION_CACHE_TTL_SECONDS:
            return hit[1]
        result = self._connected_uncached(user_a, user_b)
        if len(cache) > 5000:
            cache.clear()
        cache[key] = (now, result)
        return result

    @staticmethod
    def _connected_uncached(user_a: int, user_b: int) -> bool:
        return db.session.query(Connection.id).filter(
            or_(
                and_(Connection.requester_id == user_a, Connection.receiver_id == user_b),
                and_(Connection.requester_id == user_b, Connection.receiver_id == user_a),
            ),
            Connection.status == 'accepted',
        ).first() is not None

    def _reactable_message(self, current_user_id: int, message_id: int, event: str):
        """Return the message if the caller may react to it, else emit an
        error and return None.

        The caller must be the sender or receiver, still connected to the
        other participant, and the message must not be deleted for them.
        """
        message = Message.query.get(message_id)
        if not message or message.is_deleted:
            self.emit_error('Message not found', code='message_not_found', event=event)
            return None
        if current_user_id not in (message.sender_id, message.receiver_id):
            # Same answer as "not found" so ids can't be probed.
            self.emit_error('Message not found', code='message_not_found', event=event)
            return None
        mine_deleted = (message.deleted_by_sender if message.sender_id == current_user_id
                        else message.deleted_by_receiver)
        if mine_deleted:
            self.emit_error('Message not found', code='message_not_found', event=event)
            return None
        other = message.receiver_id if message.sender_id == current_user_id else message.sender_id
        if not self._connected_uncached(current_user_id, other):
            self.emit_error('You can no longer interact with this conversation',
                            code='not_connected', event=event)
            return None
        return message

    def sanitize_content(self, text: str) -> str:
        """Normalise message text: trim and drop control characters.

        Text is stored exactly as typed. It used to be passed through
        ``bleach.clean``, which HTML-escapes ``&``/``<``/``>``; the client
        escapes again at render time, so users saw ``&amp;``/``&lt;``
        literally. Escaping is the renderer's job.
        """
        if not text:
            return text
        try:
            return validate_body(text)
        except MessageValidationError:
            return text.strip()

    # ========================================================================
    # AUTHENTICATION DECORATOR
    # ========================================================================
    
    def auth_required(self, f):
        """Decorator to require authentication for WebSocket events"""
        # data defaults to None: Flask-SocketIO calls the handler with NO
        # arguments when the client emits an event without a payload (e.g.
        # socket.emit('activity_feed:subscribe')), which used to raise
        # "missing 1 required positional argument: 'data'".
        def decorated_function(data=None):
            current_user_id = self.get_current_user()
            if not current_user_id:
                self.emit_error('Authenitication required')
                return
            return f(current_user_id, data)
        decorated_function.__name__ = f.__name__
        return decorated_function
    
    # ========================================================================
    # EVENT HANDLERS
    # ========================================================================
    
    def register_handlers(self):
        """Register all WebSocket event handlers"""
        
        # ====================================================================
        # CONNECTION EVENTS
        # ====================================================================
        @self.socketio.on('connect')
        def handle_connect(auth):
          try:
            # Document 3 §1.1: once access_token is httponly, the client can
            # no longer read it to put it in the `auth` handshake payload.
            # Flask-SocketIO's connect handler runs inside a real Flask
            # request context, so request.cookies is available here exactly
            # like in a normal HTTP route — and since the handshake is a
            # same-origin HTTP request, the browser attaches the httponly
            # cookie automatically. Confirmed (per your infrastructure) that
            # cookies reach this handshake, so no ws-token fallback is needed.
            #
            # While ACCESS_TOKEN_HTTPONLY is False (default, pre-rollout),
            # this falls back to the original auth-payload token exactly as
            # before, so nothing changes until the flag is flipped.
            if current_app.config.get('ACCESS_TOKEN_HTTPONLY', False):
                token = request.cookies.get('access_token')
            else:
                token = auth.get('token') if auth else None

            if not token:
              return False  # returning False disconnects the client
            payload = jwt.decode(
            token,
            current_app.config['SECRET_KEY'],
            algorithms=['HS256']
            )
            user_id = payload.get('user_id')
            
            if not user_id:
              return False

            # Audit AUD-04/AUD-15: a validly signed token is not enough --
            # the account must still exist and be approved at connect time
            # (users who are mid-registration or suspended get no socket).
            account = User.query.get(user_id)
            if not account or account.status != 'approved':
              return False
            self.socket_to_user[request.sid] = user_id
            if user_id not in self.online_users:
              self.online_users[user_id] = []
            self.online_users[user_id].append(request.sid)

            # Horizontal scaling (design doc §6.3): register in the
            # distributed presence store alongside the local dicts above.
            # From this point on, is_user_online(user_id) answers
            # correctly regardless of which instance this socket landed
            # on — the local dicts above remain solely for this process's
            # own per-event sid->user_id lookups (see class docstring).
            presence_service.register_connection(user_id, request.sid, _INSTANCE_ID)

            # ISSUE-6 FIX: Join personal room so thread_list_update events arrive
            # even before the user opens any thread.
            join_room(f"user_{user_id}")

            emit('authenticated', {'user_id': user_id})
            
            connections = Connection.query.filter(or_(
                Connection.requester_id == user_id,
                Connection.receiver_id == user_id
            ),
            Connection.status == 'accepted'
            ).all()

            # ✅ FIX: Only broadcast to connections that are ACTUALLY ONLINE
            connection_ids = []
            for conn in connections:
              other_id = conn.receiver_id if conn.requester_id == user_id else conn.requester_id
              connection_ids.append(other_id)

            # ✅ Check which connections are actually online
            online_connections = presence_service.get_online_user_ids(connection_ids)

            for conn in connections:
              other_id = conn.receiver_id if conn.requester_id == user_id else conn.requester_id
              # ✅ Only emit if the other user is online
              if other_id in online_connections:
                self.emit_to_user(other_id, 'user_status_changed', {
                  'user_id': user_id,
                  'is_online': True
                })
            
            print(f'User {user_id} authenticated on WebSocket (via handshake)')
          except jwt.ExpiredSignatureError:
            return False  # Disconnect
          except jwt.InvalidTokenError:
            return False  # Disconnec
          except Exception as e:
            current_app.logger.error(f'Connect auth error: {e}')
            return False
        

        
        @self.socketio.on('disconnect')
        def handle_disconnect():
            """Client disconnected - cleanup"""
            user_id = self.socket_to_user.get(request.sid)
            
            if user_id:
                # Horizontal scaling (design doc §6.3): remove from the
                # distributed presence store FIRST, before deciding
                # locally whether to broadcast offline. This must happen
                # regardless of whether this was this user's last local
                # socket — a socket dying on Instance A must always be
                # deregistered, even if the user still has other sockets
                # live on Instance B (is_user_online will still correctly
                # report True in that case; presence_service handles the
                # multi-device logic, not this handler).
                presence_service.remove_connection(user_id, request.sid)

                # Remove this socket from user's LOCAL socket list. Note:
                # this dict only ever tracked sockets THIS process holds,
                # so "no more entries here" was never a fully accurate
                # signal for "the user has no sockets anywhere" even
                # before this refactor (a user with sockets split across
                # two processes would already have hit this). That gap is
                # exactly what presence_service.is_user_online() (checked
                # below) now closes correctly.
                if user_id in self.online_users:
                    self.online_users[user_id].remove(request.sid)
                    
                    if not self.online_users[user_id]:
                        del self.online_users[user_id]

                # Only broadcast "user went offline" if the DISTRIBUTED
                # view agrees — i.e. this really was their last socket
                # anywhere, not just their last socket on THIS process
                # (design doc §6.3 / Scenario G: multi-device, one
                # disconnect must never incorrectly flip presence to
                # offline while other devices/instances are still
                # connected).
                if not presence_service.is_user_online(user_id):
                    connections = Connection.query.filter(
                        or_(
                            Connection.requester_id == user_id,
                            Connection.receiver_id == user_id
                        ),
                        Connection.status == 'accepted'
                    ).all()

                    # ✅ Get all connection IDs and check which are online
                    connection_ids = [conn.receiver_id if conn.requester_id == user_id else conn.requester_id for conn in connections]
                    online_connections = presence_service.get_online_user_ids(connection_ids)

                    for conn in connections:
                        other_id = conn.receiver_id if conn.requester_id == user_id else conn.requester_id
                        # ✅ Only emit if the other user is online
                        if other_id in online_connections:
                            self.emit_to_user(other_id, 'user_status_changed', {
                                'user_id': user_id,
                                'is_online': False
                            })

                del self.socket_to_user[request.sid]

                # FIX 3: clean up thread presence tracking on disconnect.
                # Horizontal scaling: clear_active_thread is now the
                # distributed call (design doc §6.3) — replaces the old
                # thread_ws_manager.user_active_thread.pop(user_id, None),
                # which only worked when the thread manager's in-memory
                # dict lived in this same process (true before this
                # refactor by construction, since both managers ran in
                # the same single process — no longer a safe assumption).
                # expected_thread_id=None here matches the original's
                # unconditional pop — always clear on disconnect,
                # regardless of which thread (if any) was last active.
                presence_service.clear_active_thread(user_id)
            
            print(f'WebSocket client disconnected: {request.sid}')
      
        @self.socketio.on('authenticate')
        def handle_authenticate(data=None):
            """Legacy event kept so older cached clients keep working.

            ``connect`` is the only place a socket is authenticated: it
            verifies the token, the account's existence and approved status,
            and registers presence. This handler used to repeat a weaker copy
            of that logic (no status check, no user lookup, duplicate sid
            registration, and it could rebind a live socket to another user).
            It now only confirms the identity ``connect`` already established.
            """
            user_id = self.socket_to_user.get(request.sid)
            if user_id is None:
                emit('auth_error', {'message': 'Not authenticated'})
                return
            emit('authenticated', {'user_id': user_id})

        @self.socketio.on('send_message')
        @self.auth_required
        def handle_send_message(current_user_id, data):
            """Send message to another user"""
            client_temp_id = None
            try:
                if not isinstance(data, dict):
                    self.emit_send_failure('Invalid message payload', code='invalid_payload')
                    return

                # Echoed back to the recipient, so it must be a plain token.
                try:
                    client_temp_id = validate_client_temp_id(data.get('client_temp_id'))
                except MessageValidationError as e:
                    self.emit_send_failure(str(e), code='invalid_client_temp_id')
                    return

                if self._rate_limited(current_user_id, 'send_message', event='send_message',
                                      client_temp_id=client_temp_id):
                    return

                receiver_id = data.get('receiver_id')
                if isinstance(receiver_id, str) and receiver_id.isdigit():
                    receiver_id = int(receiver_id)
                if isinstance(receiver_id, bool) or not isinstance(receiver_id, int):
                    self.emit_send_failure('receiver_id required', client_temp_id, 'invalid_receiver')
                    return
                if receiver_id == current_user_id:
                    self.emit_send_failure('You cannot message yourself', client_temp_id, 'invalid_receiver')
                    return

                try:
                    body = validate_body(data.get('body'))
                    resources = validate_resources(data.get('resources'))
                except MessageValidationError as e:
                    self.emit_send_failure(str(e), client_temp_id, 'invalid_message')
                    return

                if not body and not resources:
                    self.emit_send_failure('Message is empty', client_temp_id, 'empty_message')
                    return

                # Check if users can message each other
                connection = Connection.query.filter(
                    or_(
                        and_(Connection.requester_id == current_user_id, Connection.receiver_id == receiver_id),
                        and_(Connection.requester_id == receiver_id, Connection.receiver_id == current_user_id)
                    ),
                    Connection.status == 'accepted'
                ).first()

                if not connection:
                    self.emit_send_failure('You must be connected to message this user',
                                           client_temp_id, 'not_connected')
                    return

                # Idempotent send: a retry of a message that was already stored
                # (ack lost, reconnect, instance restart) gets the original back.
                if client_temp_id:
                    existing = Message.query.filter_by(
                        sender_id=current_user_id, client_temp_id=client_temp_id).first()
                    if existing:
                        self.emit_to_user(current_user_id, 'message_sent', serialize_message(existing, current_user_id))
                        return

                # Save message to database. sent_at is naive UTC like every
                # other timestamp in this table.
                new_message = Message(
                    sender_id=current_user_id,
                    receiver_id=receiver_id,
                    body=body,
                    status='sent',
                    resources=resources if resources else None,
                    sent_at=_utcnow(),
                    is_read=False,
                    client_temp_id=client_temp_id
                )
                db.session.add(new_message)
                try:
                    db.session.commit()
                except IntegrityError:
                    # Two copies of the same send raced; the unique index kept
                    # one. Acknowledge that one instead of failing the sender.
                    db.session.rollback()
                    winner = Message.query.filter_by(
                        sender_id=current_user_id, client_temp_id=client_temp_id).first()
                    if winner is None:
                        raise
                    self.emit_to_user(current_user_id, 'message_sent', serialize_message(winner, current_user_id))
                    return

                # Plan §5.4/§17.6: increment the receiver's unread-message
                # counter at this exact funnel point.
                counter_cache_service.increment_unread_message_count(receiver_id)

                # One serialiser; each side gets its own from_me.
                self.emit_to_user(receiver_id, 'new_message',
                                  serialize_message(new_message, receiver_id))

                # Confirm to every session of the sender (other tabs/devices
                # render the message too), correlated by client_temp_id.
                self.emit_to_user(current_user_id, 'message_sent',
                                  serialize_message(new_message, current_user_id))

            except Exception as e:
                current_app.logger.error(f'Send message error: {e}', exc_info=True)
                db.session.rollback()
                self.emit_send_failure('Failed to send message', client_temp_id)

        @self.socketio.on('typing')
        @self.auth_required
        def handle_typing(current_user_id, data):
            """Handle typing indicator (only between connected users)."""
            try:
                if self._rate_limited(current_user_id, 'typing', event='typing', quiet=True):
                    return
                if not isinstance(data, dict):
                    return
                receiver_id = _as_int(data.get('receiver_id'))
                if receiver_id is None or receiver_id == current_user_id:
                    return
                is_typing = bool(data.get('is_typing', True))

                # A stranger must not be able to push "X is typing" (with their
                # name) into someone's UI.
                if not self.are_connected(current_user_id, receiver_id):
                    return

                conversation_key = self.create_conversation_key(current_user_id, receiver_id)

                if is_typing:
                    user = User.query.get(current_user_id)
                    self.typing_manager.set_typing(conversation_key, current_user_id)
                    self.emit_to_user(receiver_id, 'typing_started', {
                        'user_id': current_user_id,
                        'user_name': user.name if user else 'Someone'
                    })
                else:
                    self.typing_manager.remove_typing(conversation_key, current_user_id)
                    self.emit_to_user(receiver_id, 'typing_stopped', {
                        'user_id': current_user_id
                    })

            except Exception as e:
                current_app.logger.error(f'Typing indicator error: {e}', exc_info=True)

        @self.socketio.on('mark_read')
        @self.auth_required
        def handle_mark_read(current_user_id, data):
            """Mark messages addressed to the caller as read.

            Only messages whose receiver is the caller are touched (the
            service filters on it) and each sender is notified once with
            just their own message ids, so a caller can neither forge
            receipts for other people's conversations nor amplify one
            request into thousands of emits.
            """
            try:
                if self._rate_limited(current_user_id, 'mark_read', event='mark_read'):
                    return
                raw_ids = data.get('message_ids') if isinstance(data, dict) else None
                if not isinstance(raw_ids, list) or not raw_ids:
                    return
                if len(raw_ids) > MAX_MARK_READ_IDS:
                    self.emit_error('Too many message ids', code='too_many_ids', event='mark_read')
                    return
                message_ids = [i for i in (_as_int(v) for v in raw_ids) if i is not None]
                if not message_ids:
                    return

                result = dms.mark_messages_read(user_id=current_user_id, message_ids=message_ids)

                for sender_id, ids in result.sender_ids_to_notify.items():
                    self.emit_to_user(sender_id, 'messages_read', {
                        'message_ids': ids,
                        'reader_id': current_user_id,
                    })

            except Exception as e:
                current_app.logger.error(f'Mark read error: {e}', exc_info=True)
                db.session.rollback()

        @self.socketio.on('delete_message_for_me')
        @self.auth_required
        def handle_delete_for_me(current_user_id, data):
            """Delete message for current user only"""
            try:
                if self._rate_limited(current_user_id, 'delete', event='delete_message_for_me'):
                    return
                message_id = _as_int(data.get('message_id')) if isinstance(data, dict) else None
                if message_id is None:
                    self.emit_error('message_id required', code='invalid_message_id',
                                    event='delete_message_for_me')
                    return

                try:
                    dms.delete_message_for_me(user_id=current_user_id, message_id=message_id)
                except dms.DirectMessageError as e:
                    self.emit_error(e.message, code=e.code, event='delete_message_for_me')
                    return

                # Every open tab/device of this user, not just the caller.
                self.emit_to_user(current_user_id, 'message_deleted_for_you',
                                  {'message_id': message_id})

            except Exception as e:
                current_app.logger.error(f'Delete message error: {e}', exc_info=True)
                db.session.rollback()
                self.emit_error('Failed to delete message', code='delete_failed',
                                event='delete_message_for_me')

        @self.socketio.on('delete_message_for_everyone')
        @self.auth_required
        def handle_delete_for_everyone(current_user_id, data):
            """Delete message for everyone (within the service's time window).

            Delegates to direct_message_service so REST and WebSocket share
            one implementation. The inline copy compared a tz-aware 'now'
            with the naive sent_at column, raised TypeError every time and
            swallowed it, so the UI showed a deletion that never happened.
            """
            try:
                if self._rate_limited(current_user_id, 'delete', event='delete_message_for_everyone'):
                    return
                message_id = _as_int(data.get('message_id')) if isinstance(data, dict) else None
                if message_id is None:
                    self.emit_error('message_id required', code='invalid_message_id',
                                    event='delete_message_for_everyone')
                    return

                try:
                    result = dms.delete_message_for_everyone(
                        user_id=current_user_id, message_id=message_id)
                except dms.DirectMessageError as e:
                    self.emit_error(e.message, code=e.code, event='delete_message_for_everyone')
                    return

                payload = {'message_id': message_id}
                self.emit_to_user(result.sender_id, 'message_deleted_for_everyone', payload)
                self.emit_to_user(result.receiver_id, 'message_deleted_for_everyone', payload)

            except Exception as e:
                current_app.logger.error(f'Delete for everyone error: {e}', exc_info=True)
                db.session.rollback()
                self.emit_error('Failed to delete message', code='delete_failed',
                                event='delete_message_for_everyone')

        # ====================================================================
        # REACTIONS
        # ====================================================================
        
        @self.socketio.on('add_message_reaction')
        @self.auth_required
        def handle_add_reaction(current_user_id, data):
            """Add (or change) the caller's reaction on a message they can see."""
            try:
                if self._rate_limited(current_user_id, 'reaction', event='add_message_reaction'):
                    return
                if not isinstance(data, dict):
                    return
                message_id = _as_int(data.get('message_id'))
                # The wire field is called 'emoji' for compatibility with the
                # existing client, but carries the reaction TYPE key
                # ('love', 'fire', ...), i.e. a key of ALLOWED_REACTIONS.
                reaction_type = data.get('emoji', 'thumbs_up')
                if message_id is None:
                    self.emit_error('message_id required', code='invalid_message_id',
                                    event='add_message_reaction')
                    return
                if not isinstance(reaction_type, str) or reaction_type not in ALLOWED_REACTIONS:
                    self.emit_error('Unknown reaction', code='invalid_reaction',
                                    event='add_message_reaction')
                    return

                message = self._reactable_message(current_user_id, message_id, 'add_message_reaction')
                if message is None:
                    return
                emoji_char = ALLOWED_REACTIONS[reaction_type]

                existing = MessageReaction.query.filter_by(
                    message_id=message_id, user_id=current_user_id).first()
                if existing:
                    existing.reaction_type = reaction_type
                    existing.emoji = emoji_char
                else:
                    db.session.add(MessageReaction(
                        message_id=message_id, user_id=current_user_id,
                        reaction_type=reaction_type, emoji=emoji_char))
                try:
                    db.session.commit()
                except IntegrityError:
                    # Two simultaneous first reactions: the unique
                    # (message_id, user_id) constraint kept one row; update it.
                    db.session.rollback()
                    row = MessageReaction.query.filter_by(
                        message_id=message_id, user_id=current_user_id).first()
                    if row:
                        row.reaction_type = reaction_type
                        row.emoji = emoji_char
                        db.session.commit()

                reaction_data = {
                    'message_id': message_id,
                    'reactions': build_reactions_map([message_id]).get(message_id, {}),
                }
                # Only the two participants ever see it (user rooms cover every
                # session of each); the caller is one of them.
                self.emit_to_user(message.sender_id, 'reaction_added', reaction_data)
                self.emit_to_user(message.receiver_id, 'reaction_added', reaction_data)

            except Exception as e:
                current_app.logger.error(f'Add reaction error: {e}', exc_info=True)
                db.session.rollback()
                self.emit_error('Failed to add reaction', code='reaction_failed',
                                event='add_message_reaction')

        @self.socketio.on('remove_message_reaction')
        @self.auth_required
        def handle_remove_reaction(current_user_id, data):
            """Remove the caller's reaction from a message they can see."""
            try:
                if self._rate_limited(current_user_id, 'reaction', event='remove_message_reaction'):
                    return
                if not isinstance(data, dict):
                    return
                message_id = _as_int(data.get('message_id'))
                if message_id is None:
                    self.emit_error('message_id required', code='invalid_message_id',
                                    event='remove_message_reaction')
                    return

                message = self._reactable_message(current_user_id, message_id, 'remove_message_reaction')
                if message is None:
                    return

                reaction = MessageReaction.query.filter_by(
                    message_id=message_id, user_id=current_user_id).first()
                if not reaction:
                    return
                db.session.delete(reaction)
                db.session.commit()

                reaction_data = {
                    'message_id': message_id,
                    'reactions': build_reactions_map([message_id]).get(message_id, {}),
                }
                self.emit_to_user(message.sender_id, 'reaction_removed', reaction_data)
                self.emit_to_user(message.receiver_id, 'reaction_removed', reaction_data)

            except Exception as e:
                current_app.logger.error(f'Remove reaction error: {e}', exc_info=True)
                db.session.rollback()
                self.emit_error('Failed to remove reaction', code='reaction_failed',
                                event='remove_message_reaction')

        # ====================================================================
        # ONLINE STATUS
        # ====================================================================
        
        @self.socketio.on('get_online_status')
        @self.auth_required
        def handle_get_online_status(current_user_id, data):
            """Get online status of specific users or all connections"""
            try:
                user_ids = data.get('user_ids', [])
                
                if not user_ids:
                    # Get all connections
                    connections = Connection.query.filter(
                        or_(
                            Connection.requester_id == current_user_id,
                            Connection.receiver_id == current_user_id
                        ),
                        Connection.status == 'accepted'
                    ).all()
                    
                    user_ids = []
                    for conn in connections:
                        other_id = conn.receiver_id if conn.requester_id == current_user_id else conn.requester_id
                        user_ids.append(other_id)
                
                online_ids = presence_service.get_online_user_ids(user_ids)
                statuses = {uid: uid in online_ids for uid in user_ids}
                emit('online_statuses', {'statuses': statuses})
                
            except Exception as e:
                current_app.logger.error(f'Get online status error: {e}')
        
        @self.socketio.on('request_unread_count')
        @self.auth_required
        def handle_request_unread_count(current_user_id, data):
            """Get unread message count"""
            try:
                unread_count = Message.query.filter(
                    Message.receiver_id == current_user_id,
                    Message.is_read == False,
                    Message.deleted_by_receiver == False
                ).count()
                
                emit('unread_count', {'count': unread_count})
                
            except Exception as e:
                current_app.logger.error(f'Unread count error: {e}')

        # ====================================================================
        # SYNC STATE (Batch 2)
        # ====================================================================
        #
        # This existed, fully written, in services/websocket_events.py —
        # but that whole module is dead code: app.py only wires up
        # services/websocket_messages.py's init_message_websocket (see the
        # note at app.py's import of it), so 'sync_state' was never an
        # event the live server actually listened for, and the frontend
        # never emitted it either. Ported here (into the module that's
        # actually registered) rather than just registering the old file,
        # since nothing else in that file has been verified against the
        # current schema the way this handler's field references were
        # checked here (User/Message/ThreadMember/ThreadMessage field
        # names all confirmed against models.py before porting).
        #
        # static/js/message/message.websocket.js emits this after a
        # reconnect, with the timestamp of the last message it saw, so a
        # client that was briefly disconnected (phone sleep, network
        # blip) can catch up on anything it missed instead of silently
        # having a gap in its message history.

        @self.socketio.on('sync_state')
        @self.auth_required
        def handle_sync_state(current_user_id, data):
            """
            Sync state after reconnection.
            Client sends the last timestamp it saw; server sends everything
            since then.

            Expected payload: {'last_sync': '2025-01-15T10:30:00Z'}
            """
            try:
                last_sync_str = (data or {}).get('last_sync')

                if not last_sync_str:
                    # No previous sync point to work from (e.g. first-ever
                    # connect this session) — nothing to catch up on.
                    emit('sync_complete', {
                        'messages': [],
                        'current_timestamp': datetime.now(timezone.utc).isoformat()
                    })
                    return

                last_sync = datetime.fromisoformat(last_sync_str.replace('Z', '+00:00'))

                missed_messages = Message.query.filter(
                    Message.receiver_id == current_user_id,
                    Message.sent_at > last_sync,
                    Message.deleted_by_receiver == False
                ).order_by(Message.sent_at.asc()).limit(100).all()

                thread_ids = [
                    m.thread_id for m in
                    ThreadMember.query.filter_by(student_id=current_user_id).all()
                ]

                missed_thread_messages = []
                if thread_ids:
                    missed_thread_messages = ThreadMessage.query.filter(
                        ThreadMessage.thread_id.in_(thread_ids),
                        ThreadMessage.sent_at > last_sync
                    ).order_by(ThreadMessage.sent_at.asc()).limit(100).all()

                messages_data = []
                for msg in missed_messages:
                    sender = User.query.get(msg.sender_id)
                    messages_data.append({
                        'type': 'direct',
                        'id': msg.id,
                        'sender_id': msg.sender_id,
                        'sender': {
                            'id': sender.id,
                            'username': sender.username,
                            'name': sender.name,
                            'avatar': sender.avatar
                        } if sender else None,
                        'text_content': msg.body,
                        'resources': msg.resources,
                        'sent_at': msg.sent_at.isoformat(),
                        'status': msg.status
                    })

                for msg in missed_thread_messages:
                    sender = User.query.get(msg.sender_id)
                    messages_data.append({
                        'type': 'thread',
                        'id': msg.id,
                        'thread_id': msg.thread_id,
                        'sender_id': msg.sender_id,
                        'sender': {
                            'id': sender.id,
                            'username': sender.username,
                            'name': sender.name,
                            'avatar': sender.avatar
                        } if sender else None,
                        'text_content': msg.text_content,
                        # The ported-from-dead-code version of this
                        # referenced msg.resources, which does not exist
                        # on ThreadMessage (only Message has that field) —
                        # it would have raised an AttributeError the
                        # moment this ever actually ran. ThreadMessage's
                        # real attachment fields are surfaced instead.
                        'attachment': {
                            'url': msg.attachment_url,
                            'name': msg.attachment_name,
                            'type': msg.attachment_type,
                        } if msg.attachment_url else None,
                        'sent_at': msg.sent_at.isoformat()
                    })

                emit('sync_complete', {
                    'messages': messages_data,
                    'count': len(messages_data),
                    'current_timestamp': datetime.now(timezone.utc).isoformat()
                })

            except Exception as e:
                current_app.logger.error(f'Sync state error: {e}')
                emit('sync_complete', {
                    'messages': [],
                    'current_timestamp': datetime.now(timezone.utc).isoformat()
                })

        # ====================================================================
        # PING/PONG
        # ====================================================================
        
        @self.socketio.on('ping')
        def handle_ping():
            """Keep-alive ping"""
            emit('pong', {'timestamp': datetime.now(timezone.utc).isoformat()})

        @self.socketio.on('activity_feed:subscribe')
        @self.auth_required
        def handle_activity_feed_subscribe(current_user_id, data):
            """
            Join the global Live Activity broadcast room.

            Deliberately opt-in (unlike the per-user room joined
            automatically in handle_connect above) rather than having
            every connected socket join on connect: a user only pays the
            bandwidth cost of the global/campus-pulse feed while they
            actually have the Activity Feed section open.

            `data` is unused — matches the existing no-payload handlers
            in this file (e.g. handle_request_unread_count above), which
            also declare a required `data` param even though they ignore
            it, since auth_required's decorated_function always forwards
            exactly one positional arg.
            """
            try:
                join_room('activity_pulse:global')
            except Exception as e:
                current_app.logger.error(f'Activity feed subscribe error: {e}')

        @self.socketio.on('activity_feed:unsubscribe')
        @self.auth_required
        def handle_activity_feed_unsubscribe(current_user_id, data):
            """Leave the global Live Activity broadcast room. `data` unused — see handle_activity_feed_subscribe above."""
            try:
                leave_room('activity_pulse:global')
            except Exception as e:
                current_app.logger.error(f'Activity feed unsubscribe error: {e}')


# ============================================================================
# GLOBAL INSTANCE
# ============================================================================

message_ws_manager = MessageWebSocketManager()


def init_message_websocket(app):
    """Initialize Message WebSocket manager with Flask app"""
    return message_ws_manager.init_app(app)
