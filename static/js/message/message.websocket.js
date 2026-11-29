/**
 * Message WebSocket Client — PRODUCTION
 * Real-time messaging events via Socket.IO.
 * Uses messageState.getCurrentUserId() — no window globals.
 * Deleted messages are soft-deleted (kept in DOM with placeholder).
 */

import { WS_EVENTS, RECONNECT_INTERVAL, TYPING_TIMEOUT } from './message.constants.js';
import * as messageState from './message.state.js';
import { isPageVisible } from './message.utils.js';
import {
  renderNewMessage,
  updateMessageInUI,
  markMessageAsDeleted,
  showTypingIndicator,
  hideTypingIndicator,
  updatePartnerStatus,
  updateMessageReadState,
} from './message.render.js';

const _toast = (msg, type) => { const fn = window.showToast || globalThis.showToast; fn?.(msg, type); };
import { socket } from "../core/socket.js";


// ============================================================================
// WEBSOCKET CLASS
// ============================================================================

class MessageWebSocket {
  constructor() {
    this.socket              = null;
    this.isConnected         = false;
    this.reconnectAttempts   = 0;
    this.maxReconnectAttempts = 10;
    this.typingTimer         = null;
    this.token               = null;
    this._handlersRegistered = false;  // ← guard against duplicate registration
  }

  // --------------------------------------------------------------------------
  // CONNECT / DISCONNECT
  // --------------------------------------------------------------------------

  connect() {
  
    
    this.socket = socket;

    this._registerHandlers();

    // ⚠️ The socket is a shared singleton and may already be connected by the
    // time connect() is called — in that case the 'connect' event already fired
    // and will never fire again, so isConnected would stay false forever.
    // Sync state immediately if the socket is already up.
    if (this.socket.connected) {
      console.log('✅ WS already connected — syncing state');
      this.isConnected = true;
      messageState.setWebSocketConnected(true);
      this._retryFailedMessages();
    }
    // Note: do NOT emit 'authenticate' here — the backend authenticates via
    // the Socket.IO handshake auth object, not a post-connect event.
    // Make sure your core/socket.js passes { auth: { token } } when connecting.
  }

  disconnect() {
    this.socket?.disconnect();
    this.socket      = null;
    this.isConnected = false;
    messageState.setWebSocketConnected(false);
  }

  // --------------------------------------------------------------------------
  // EVENT HANDLERS
  // --------------------------------------------------------------------------

  _registerHandlers() {
    // CRITICAL: Only register handlers once — calling connect() again (e.g.
    // when the user navigates back to Messages) must NOT stack duplicate listeners.
    if (this._handlersRegistered) return;
    this._handlersRegistered = true;

    const s = this.socket;

    // ── Connection lifecycle ──────────────────────────────────────────────

    s.on(WS_EVENTS.CONNECT, () => {
      console.log('✅ WS connected');

      // Batch 2: read the last-known-good message timestamp BEFORE
      // setWebSocketConnected(true) below overwrites messageState's
      // (different) lastSyncTime field to "now" — see
      // lastMessageReceivedAt's own comment in message.state.js.
      const lastSync = messageState.lastMessageReceivedAt;

      this.reconnectAttempts   = 0;
      this.isConnected= true;
      messageState.setWebSocketConnected(true);


      // No 'authenticate' emit: the server authenticates the handshake
      // cookie in its connect handler (and 'authenticated' arrives from there).
      this._retryFailedMessages();

      // Batch 2: ask the server for anything missed while disconnected
      // (phone sleep, network blip, tab backgrounded). On a true first
      // connect (lastSync is null) the server just replies with an empty
      // sync_complete — see handle_sync_state() in
      // services/websocket_messages.py.
      s.emit(WS_EVENTS.SYNC_STATE, {
        last_sync: lastSync,
        after_id:  messageState.messageState.lastMessageReceivedId,
      });

      // Hide reconnecting banner
      import('./message.render.js').then(r => r.hideReconnectingBanner());
    });

    s.on(WS_EVENTS.SYNC_COMPLETE, (data) => {
      const missed = data?.messages || [];

      // More than one page was missed: keep pulling from where this page ended.
      if (data?.has_more && data.next_cursor) {
        s.emit(WS_EVENTS.SYNC_STATE, data.next_cursor);
      }
      if (missed.length === 0) return;

      console.log(`🔄 Sync: ${missed.length} message(s) missed while disconnected`);

      const currentPartnerId = messageState.getCurrentPartnerId();
      const touchedPartners = new Set();

      for (const msg of missed) {
        if (msg.type && msg.type !== 'direct') {
          // Thread messages aren't part of this module's state (threads
          // have their own module) — only direct messages are merged here.
          continue;
        }
        messageState.addMessage(msg);
        touchedPartners.add(msg.sender_id);

        if (msg.sender_id === currentPartnerId) {
          renderNewMessage(msg);
        } else {
          messageState.incrementUnreadCount(msg.sender_id);
        }
      }

      // Refresh the conversation list preview for anyone who sent
      // something while we were disconnected.
      import('./message.render.js').then(r => {
        touchedPartners.forEach(partnerId => {
          if (partnerId !== currentPartnerId) r.updateConversationItem(partnerId);
        });
      });

      this.updateUnreadBadge();

      if (touchedPartners.size > 0 && !touchedPartners.has(currentPartnerId)) {
        _toast(`${missed.length} message(s) received while you were away`, 'info');
      }
    });

    s.on(WS_EVENTS.AUTHENTICATED, (data) => {
      console.log('✅ WS authenticated — user', data.user_id);
      

      // ⭐ Store current user ID in state (safe, no window globals)
      messageState.setCurrentUserId(data.user_id);

      this._requestOnlineStatus();
      this._requestUnreadCount();
    });

    s.on(WS_EVENTS.DISCONNECT, () => {
      console.log('❌ WS disconnected');
      this.isConnected = false;
      messageState.setWebSocketConnected(false);
      import('./message.render.js').then(r => r.showReconnectingBanner());
    });

    s.on('connect_error', () => {
      this.reconnectAttempts++;
      if (this.reconnectAttempts >= this.maxReconnectAttempts) {
        _toast('Connection failed — check your network', 'error');
      }
    });

    s.on(WS_EVENTS.AUTH_ERROR, () => {
      _toast('Authentication failed — please refresh', 'error');
    });

    // ── Messages ─────────────────────────────────────────────────────────

    s.on(WS_EVENTS.NEW_MESSAGE, (data) => {
      const currentPartnerId  = messageState.getCurrentPartnerId();
      const currentUserId     = messageState.getCurrentUserId();

      messageState.addMessage(data);

      if (currentPartnerId === data.sender_id) {
        // Viewing this conversation — render it. It is only marked read
        // while the tab is actually visible; otherwise it stays unread and
        // is marked when the user comes back (see markVisibleConversationRead).
        renderNewMessage(data);
        if (isPageVisible()) {
          this.markMessagesRead([data.id]);
          data.is_read = true;
        } else {
          messageState.incrementUnreadCount(data.sender_id);
          messageState.updateConversation(data.sender_id, {
            last_message:    data,
            last_message_at: data.sent_at,
          });
        }
      } else {
        messageState.incrementUnreadCount(data.sender_id);
        messageState.updateConversation(data.sender_id, {
          last_message:    data,
          last_message_at: data.sent_at,
        });
        // Lazy import to avoid circular reference
        import('./message.render.js').then(r => r.updateConversationItem(data.sender_id));

        const name    = data.sender?.name || 'Someone';
        const preview = data.body?.substring(0, 50) || '📎 Attachment';
        _toast(`${name}: ${preview}`, 'info');
      }

      this.updateUnreadBadge();
    });

    s.on(WS_EVENTS.MESSAGE_SENT, (data) => {
      // The ack goes to every session of the sender. This tab only has an
      // optimistic bubble for sends it started itself; for one sent from
      // another tab/device the message is new here.
      const startedHere = data.client_temp_id &&
        messageState.messageState.messages.some(m => m.client_temp_id === data.client_temp_id && m.id !== data.id);

      if (startedHere) {
        messageState.updateMessageStatus(data.client_temp_id, data);
        updateMessageInUI(data.client_temp_id, data);
        messageState.setSendingMessage(false);
      } else if (!messageState.getMessages().some(m => m.id === data.id)) {
        if (messageState.getCurrentPartnerId() === data.receiver_id) {
          messageState.addMessage(data);
          renderNewMessage(data);
        }
      }

      // Update the preview of the conversation the message was sent TO,
      // not whichever one is open when the ack arrives.
      const pid = data.receiver_id;
      if (pid) {
        messageState.updateConversation(pid, {
          last_message:    data,
          last_message_at: data.sent_at,
        });
        import('./message.render.js').then(r => r.updateConversationItem(pid));
      }
    });

    s.on(WS_EVENTS.MESSAGE_ERROR, (data) => {
      this._markSendFailed(data);
      messageState.setSendingMessage(false);
      _toast(data.message || 'Failed to send message', 'error');
    });

    // Structured errors for every other event: { message, code, event,
    // client_temp_id? }. Previously these were dropped silently.
    const DM_ERROR_EVENTS = new Set([
      'send_message', 'typing', 'mark_read', 'add_message_reaction',
      'remove_message_reaction', 'delete_message_for_me',
      'delete_message_for_everyone', 'sync_state', 'get_online_status',
    ]);
    s.on(WS_EVENTS.ERROR, (data) => {
      // The socket is shared with other modules (threads); only handle
      // errors raised by direct-message events.
      if (!data || !DM_ERROR_EVENTS.has(data.event)) return;
      if (data.client_temp_id) this._markSendFailed(data);

      // Undo optimistic UI for actions the server refused.
      if (data.event === 'add_message_reaction') {
        document.dispatchEvent(new CustomEvent('messages:resync'));
      } else if (data.event === 'delete_message_for_me' || data.event === 'delete_message_for_everyone') {
        document.dispatchEvent(new CustomEvent('messages:resync'));
      }
      _toast(data.message || 'Something went wrong', 'error');
    });

    // Read receipts: the partner read our messages.
    s.on(WS_EVENTS.MESSAGES_READ, (data) => {
      const ids = data?.message_ids || [];
      messageState.markMessagesRead(ids);
      updateMessageReadState(ids);
    });

    /**
     * ⭐ Soft-delete — keep message in DOM, show placeholder.
     * Do NOT call removeMessageFromUI / remove() on the element.
     */
    s.on(WS_EVENTS.MESSAGE_DELETED_FOR_YOU, (data) => {
      messageState.softDeleteMessage(data.message_id);
      markMessageAsDeleted(data.message_id);
    });

    s.on(WS_EVENTS.MESSAGE_DELETED_FOR_EVERYONE, (data) => {
      messageState.softDeleteMessage(data.message_id);
      markMessageAsDeleted(data.message_id);
    });

    // ── Typing ────────────────────────────────────────────────────────────

    s.on(WS_EVENTS.TYPING_STARTED, (data) => {
      messageState.setUserTyping(data.user_id, true);
      if (messageState.getCurrentPartnerId() === data.user_id) {
        showTypingIndicator();
      }
    });

    s.on(WS_EVENTS.TYPING_STOPPED, (data) => {
      messageState.setUserTyping(data.user_id, false);
      if (messageState.getCurrentPartnerId() === data.user_id) {
        hideTypingIndicator();
      }
    });

    // ── Reactions ─────────────────────────────────────────────────────────

    s.on(WS_EVENTS.REACTION_ADDED, (data) => {
      messageState.updateMessageReaction(data.message_id, data.reactions);
      this._updateReactionUI(data.message_id, data.reactions);
      messageState.confirmOptimisticReaction(data.message_id);
    });

    s.on(WS_EVENTS.REACTION_REMOVED, (data) => {
      messageState.updateMessageReaction(data.message_id, data.reactions);
      this._updateReactionUI(data.message_id, data.reactions);
    });

    // ── Online status ─────────────────────────────────────────────────────

    s.on(WS_EVENTS.USER_STATUS_CHANGED, (data) => {
      messageState.setUserOnline(data.user_id, data.is_online);
      updatePartnerStatus(data.user_id, data.is_online);
      this._updateConvListStatus(data.user_id, data.is_online);
    });

    s.on(WS_EVENTS.ONLINE_STATUSES, (data) => {
      // Server payload: { statuses: { "<user_id>": boolean, … } }
      const statuses = data?.statuses ?? {};
      Object.entries(statuses).forEach(([uid, online]) => {
        const id = parseInt(uid, 10);
        if (Number.isNaN(id)) return;
        messageState.setUserOnline(id, online);
        updatePartnerStatus(id, online);
        this._updateConvListStatus(id, online);
      });
    });

    s.on(WS_EVENTS.UNREAD_COUNT, (data) => {
      messageState.setTotalUnreadCount(data.count ?? 0);
      this.updateUnreadBadge();
    });

    s.on(WS_EVENTS.PONG, () => { /* keep-alive */ });
  }

  // --------------------------------------------------------------------------
  // EMIT HELPERS
  // --------------------------------------------------------------------------

  sendMessage(receiverId, body, resources = [], clientTempId = null) {
    if (!this.isConnected) {
      _toast('Cannot send — reconnecting…', 'warning');
      return null;
    }
    const payload = {
      receiver_id:    receiverId,
      body,
      resources,
      client_temp_id: clientTempId || `temp_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    };
    this.socket.emit(WS_EVENTS.SEND_MESSAGE, payload);
    return payload.client_temp_id;
  }

  sendTyping(partnerId, isTyping) {
    if (!this.isConnected) return;
    clearTimeout(this.typingTimer);
    this.socket.emit(WS_EVENTS.TYPING, { receiver_id: partnerId, is_typing: isTyping });
    if (isTyping) {
      this.typingTimer = setTimeout(() => this.sendTyping(partnerId, false), TYPING_TIMEOUT);
    }
  }

  markMessagesRead(messageIds) {
    if (!this.isConnected || !messageIds?.length) return;
    this.socket.emit(WS_EVENTS.MARK_READ, { message_ids: messageIds });
  }

  _markSendFailed(data) {
    if (!data?.client_temp_id) return;
    messageState.markMessageAsFailed(data.client_temp_id);
    const safeId = (window.CSS && CSS.escape) ? CSS.escape(data.client_temp_id) : data.client_temp_id;
    document.querySelector(`[data-temp-id="${safeId}"]`)?.classList.add('message-failed');
  }

  /**
   * Mark every unread incoming message of the open conversation as read —
   * but only while the page is visible, so a backgrounded tab never
   * produces "read" receipts for messages nobody has seen.
   */
  markVisibleConversationRead() {
    if (!isPageVisible()) return;
    const partnerId = messageState.getCurrentPartnerId();
    const currentUserId = messageState.getCurrentUserId();
    if (!partnerId || !currentUserId) return;

    const unread = messageState.getMessages()
      .filter(m => m.receiver_id === currentUserId && m.sender_id === partnerId && !m.is_read);
    if (unread.length === 0) return;

    this.markMessagesRead(unread.map(m => m.id));
    unread.forEach(m => { m.is_read = true; });
    messageState.clearUnreadCount(partnerId);
    this.updateUnreadBadge();
    import('./message.render.js').then(r => r.updateConversationItem(partnerId));
  }

  deleteMessage(messageId, deleteForEveryone = false) {
    if (!this.isConnected) return;
    const event = deleteForEveryone ? WS_EVENTS.DELETE_FOR_EVERYONE : WS_EVENTS.DELETE_FOR_ME;
    this.socket.emit(event, { message_id: messageId });
  }

  addReaction(messageId, reactionType) {
    if (!this.isConnected) return;
    this.socket.emit(WS_EVENTS.ADD_REACTION, { message_id: messageId, emoji: reactionType });
  }

  removeReaction(messageId) {
    if (!this.isConnected) return;
    this.socket.emit(WS_EVENTS.REMOVE_REACTION, { message_id: messageId });
  }

  updateUnreadBadge() {
    const badge = document.getElementById('message-badge');
    if (!badge) return;
    const count = messageState.getTotalUnreadCount();
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  // --------------------------------------------------------------------------
  // PRIVATE
  // --------------------------------------------------------------------------

  _requestOnlineStatus() {
    if (!this.isConnected) return;
    this.socket.emit(WS_EVENTS.GET_ONLINE_STATUS, {});
  }

  _requestUnreadCount() {
    if (!this.isConnected) return;
    this.socket.emit(WS_EVENTS.REQUEST_UNREAD_COUNT, {});
  }

  async _retryFailedMessages() {
    const failed = messageState.getFailedMessages();
    for (const msg of failed) {
      this.sendMessage(msg.receiver_id, msg.body, msg.resources || [], msg.client_temp_id);
      messageState.removeFromRetryQueue(msg.client_temp_id);
    }
  }

  _updateReactionUI(messageId, reactions) {
    const messageEl = document.querySelector(`[data-message-id="${messageId}"]`);
    if (!messageEl) return;

    const container = messageEl.querySelector('.message-reactions');
    if (!container) return;

    if (!reactions || Object.keys(reactions).length === 0) {
      container.innerHTML = '';
      return;
    }

    const isOwn = messageEl.dataset.isOwn === 'true';
    container.innerHTML = Object.entries(reactions).map(([type, data]) => `
      <span class="reaction-badge flex items-center gap-0.5 text-xs bg-white border border-gray-200
                   rounded-full px-2 py-0.5 shadow-sm cursor-pointer hover:bg-indigo-50 transition-colors"
            data-action="react-to-message"
            data-reaction="${type}"
            data-message-id="${messageId}">
        ${data.emoji} <span class="font-medium text-gray-700">${data.count}</span>
      </span>
    `).join('');
  }

  _updateConvListStatus(userId, isOnline) {
    const el = document.querySelector(`.conversation-item[data-partner-id="${userId}"]`);
    const dot = el?.querySelector('.rounded-full.border-2');
    if (!dot) return;
    dot.classList.toggle('bg-emerald-500', isOnline);
    dot.classList.toggle('bg-gray-300', !isOnline);
  }
}

// Export singleton
export const messageWS = new MessageWebSocket();
