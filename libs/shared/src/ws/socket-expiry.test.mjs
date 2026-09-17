import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

import {
  WS_TICKET_EXPIRED_CLOSE_CODE,
  closeSocketWhenTicketExpires,
} from '../../dist/ws/socket-expiry.js';

/**
 * The invariant: a websocket opened with a short-lived ticket does not outlive it.
 *
 * A review measured four of the five ticketed sockets in this product holding open until the client
 * chose to disconnect, so an operator suspension stopped new sign-ins while a browser tab left open
 * kept receiving live device state and signalling events indefinitely.
 */
function fakeSocket() {
  const socket = {
    closed: /** @type {Array<{ code: number, reason: string }>} */ ([]),
    /** @type {Array<() => void>} */ closeListeners: [],
    close(code, reason) {
      socket.closed.push({ code, reason });
    },
    on(event, listener) {
      if (event === 'close') socket.closeListeners.push(listener);
      return socket;
    },
  };
  return socket;
}

test('closes the socket when the ticket expires, and not before', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const socket = fakeSocket();
    const now = 1_000_000;
    closeSocketWhenTicketExpires(socket, now + 60_000, now);

    mock.timers.tick(59_000);
    assert.deepEqual(socket.closed, [], 'closed while the ticket was still valid');

    mock.timers.tick(1_001);
    assert.deepEqual(socket.closed, [
      { code: WS_TICKET_EXPIRED_CLOSE_CODE, reason: 'ticket expired' },
    ]);
  } finally {
    mock.timers.reset();
  }
});

test('an unreadable expiry closes rather than never expiring', () => {
  // The direction that matters. "No expiry means no timer" makes a malformed ticket the one
  // credential that outlives everything, which is what three of these sockets did.
  for (const value of [undefined, null, 'soon', Number.NaN, {}]) {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const socket = fakeSocket();
      closeSocketWhenTicketExpires(socket, value, 1_000_000);
      mock.timers.tick(1_001);
      assert.equal(socket.closed.length, 1, `an expiry of ${String(value)} left the socket open`);
    } finally {
      mock.timers.reset();
    }
  }
});

test('an already-expired ticket closes promptly rather than scheduling nothing', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const socket = fakeSocket();
    const now = 1_000_000;
    closeSocketWhenTicketExpires(socket, now - 500_000, now);
    mock.timers.tick(1_001);
    assert.equal(socket.closed.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a socket the client closed first does not leave a timer behind', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const socket = fakeSocket();
    const now = 1_000_000;
    closeSocketWhenTicketExpires(socket, now + 60_000, now);
    assert.equal(socket.closeListeners.length, 1, 'nothing cleans the timer up');

    for (const listener of socket.closeListeners) listener();
    mock.timers.tick(120_000);
    assert.deepEqual(socket.closed, [], 'closed a socket that had already gone');
  } finally {
    mock.timers.reset();
  }
});
