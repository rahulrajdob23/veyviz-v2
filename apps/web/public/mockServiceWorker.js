/* eslint-disable */
/* tslint:disable */

/**
 * Mock Service Worker (1.3.1).
 * @see https://github.com/mswjs/mock-service-worker
 * @license MIT
 */
const INTEGRITY_CHECKSUM = '65d33ca82955e1c5928aed19d1bdf3f9';
const bypassHeaderName = 'x-msw-bypass';
const activeClientIds = new Set();

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', async function (event) {
  const clientId = event.source.id;

  if (!clientId || !self.clients) {
    return;
  }

  const client = await self.clients.get(clientId);

  if (!client) {
    return;
  }

  const allClients = await self.clients.matchAll({
    type: 'window',
  });

  switch (event.data) {
    case 'KEEPALIVE_REQUEST': {
      sendToClient(client, {
        type: 'KEEPALIVE_RESPONSE',
      });
      break;
    }

    case 'INTEGRITY_CHECK_REQUEST': {
      sendToClient(client, {
        type: 'INTEGRITY_CHECK_RESPONSE',
        payload: INTEGRITY_CHECKSUM,
      });
      break;
    }

    case 'MOCK_ACTIVATE': {
      activeClientIds.add(clientId);

      sendToClient(client, {
        type: 'MOCKING_ENABLED',
        payload: true,
      });
      break;
    }

    case 'MOCK_DEACTIVATE': {
      activeClientIds.delete(clientId);
      break;
    }

    case 'CLIENT_CLOSED': {
      activeClientIds.delete(clientId);

      const remainingClients = allClients.filter((client) => client.id !== clientId);

      if (remainingClients.length === 0) {
        self.registration.unregister();
      }

      break;
    }
  }
});

self.addEventListener('fetch', function (event) {
  const { request } = event;

  if (request.method === 'HEAD' || request.method === 'OPTIONS') {
    return;
  }

  const accept = request.headers.get('accept') || '';

  if (!accept.includes('text') && !accept.includes('json')) {
    return;
  }

  const requestClone = request.clone();
  const getOriginalResponse = () => fetch(requestClone);

  if (request.headers.get(bypassHeaderName) === 'true') {
    return;
  }

  if (!activeClientIds.size) {
    return;
  }

  event.respondWith(
    new Promise(async (resolve, reject) => {
      const client = await resolveRelevantClient(event);

      if (!client) {
        return resolve(getOriginalResponse());
      }

      const requestId = crypto.randomUUID();

      const channel = new BroadcastChannel('msw');
      channel.postMessage({
        type: 'REQUEST',
        payload: {
          id: requestId,
          url: request.url,
          method: request.method,
          headers: Object.fromEntries(request.headers.entries()),
          cache: request.cache,
          mode: request.mode,
          credentials: request.credentials,
          redirect: request.redirect,
          referrer: request.referrer,
          referrerPolicy: request.referrerPolicy,
          integrity: request.integrity,
          body: await request.text(),
        },
      });

      const executeMoCK = async () => {
        const response = await waitForResponse(channel, requestId);

        switch (response.type) {
          case 'MOCK_SUCCESS': {
            resolve(
              new Response(response.payload.body, {
                status: response.payload.status,
                statusText: response.payload.statusText,
                headers: response.payload.headers,
              }),
            );
            break;
          }

          case 'MOCK_NOT_FOUND': {
            resolve(getOriginalResponse());
            break;
          }

          case 'NETWORK_ERROR': {
            reject(new Error('Mocked network error'));
            break;
          }
        }
      };

      executeMoCK().catch((error) => {
        console.error('[MSW] Failed to handle request:', error);
        resolve(getOriginalResponse());
      });
    }),
  );
});

async function resolveRelevantClient(event) {
  const client = await self.clients.get(event.clientId);

  if (client) {
    return client;
  }

  const allClients = await self.clients.matchAll({
    type: 'window',
  });

  return allClients
    .filter((client) => client.visibilityState === 'visible')
    .find((client) => activeClientIds.has(client.id));
}

function sendToClient(client, message) {
  return client.postMessage(message);
}

function waitForResponse(channel, requestId) {
  return new Promise((resolve) => {
    const listener = (event) => {
      if (event.data.type === 'RESPONSE' && event.data.payload.id === requestId) {
        channel.removeEventListener('message', listener);
        resolve(event.data.payload);
      }
    };

    channel.addEventListener('message', listener);
  });
}
