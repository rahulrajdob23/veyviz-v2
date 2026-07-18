import type { ScreenAction, ScreenDefinition, ScreenStatePayload } from './types';
import { buildScreenTextBindings } from './screenStateBindings';
import {
  RUNTIME_SCREEN_ACTION_SLOTS,
  RUNTIME_SCREEN_HTML,
  RUNTIME_SCREEN_SOURCE_SHA256,
} from './runtimeScreenAssets.generated';

export function buildExactScreenSource(screen: ScreenDefinition):
  | { html: string; baseUrl: string }
  | { uri: string } {
  if (screen.asset.kind === 'missing') {
    return {
      html: buildMissingAssetHost(screen),
      baseUrl: 'about:blank',
    };
  }

  const runtimeHtml = RUNTIME_SCREEN_HTML[screen.asset.sourceBundlePath];
  if (!runtimeHtml) return { html: buildMissingAssetHost(screen), baseUrl: 'about:blank' };
  return { html: runtimeHtml, baseUrl: 'about:blank' };
}

function buildMissingAssetHost(screen: ScreenDefinition) {
  const sourceBundlePath = screen.asset.sourceBundlePath;
  const reason = screen.asset.kind === 'missing' ? screen.asset.reason : 'Exact exported screen asset is not available.';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Missing exact Stitch asset</title>
<style>
  html, body { margin: 0; padding: 0; background: #000; color: #fff; font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; }
  main { padding: 24px; line-height: 1.5; }
  code { display: block; white-space: pre-wrap; margin-top: 12px; padding: 12px; background: #111; border: 1px solid #333; border-radius: 8px; }
</style>
</head>
<body>
  <main>
    <h1>Exact Stitch asset not available</h1>
    <p>The mobile host intentionally does not recreate this screen. Add the exact exported screen asset at the expected path below.</p>
    <code>${escapeHtml(sourceBundlePath)}</code>
    <p>${escapeHtml(reason)}</p>
  </main>
</body>
</html>`;
}

export function buildNavigationBridgeScript(
  actions: ScreenAction[],
  screenId = 'unknown-screen',
  nonce = 'missing-nonce',
) {
  const payload = JSON.stringify(actions);
  const stableBindingsPayload = JSON.stringify(resolveStableActionBindings(actions, screenId));
  const screenIdPayload = JSON.stringify(screenId);
  const noncePayload = JSON.stringify(nonce);

  return `
(function () {
  var actions = ${payload};
  var stableBindings = ${stableBindingsPayload};
  var screenId = ${screenIdPayload};
  var nonce = ${noncePayload};
  var RN = window.ReactNativeWebView;
  if (window.__VEYVIZ_NATIVE_NAV_BRIDGE__ === nonce) return;
  window.__VEYVIZ_NATIVE_NAV_BRIDGE__ = nonce;

  function send(message) {
    if (RN && RN.postMessage) {
      RN.postMessage(JSON.stringify(message));
    }
  }

  function runAction(action, selectionIndex) {
    if (!action) return;
    var selection = Number.isInteger(selectionIndex) && selectionIndex >= 0 && selectionIndex <= 199
      ? { selectionIndex: selectionIndex }
      : {};
    if (action.behavior === 'back') {
      send({ type: 'back', actionKey: action.key, screenId: screenId, nonce: nonce });
      return;
    }
    if (action.behavior === 'disabled' || !action.target) {
      if (action.behavior === 'native') {
        send(Object.assign({ type: 'native', actionKey: action.key, screenId: screenId, nonce: nonce }, selection));
        return;
      }
      send({ type: 'disabled', actionKey: action.key, screenId: screenId, nonce: nonce, reason: action.note || action.key });
      return;
    }
    send(Object.assign({ type: 'navigate', actionKey: action.key, screenId: screenId, nonce: nonce, target: action.target }, selection));
  }

  function bindStableActions() {
    if (!document.body || !document.querySelector) return;
    stableBindings.forEach(function(binding) {
      var node = document.querySelector('[data-veyviz-action-slot="' + binding.slot + '"]');
      if (!node || !node.setAttribute) return;
      node.setAttribute('data-veyviz-action', binding.actionKey);
      node.setAttribute('data-veyviz-selection-index', String(binding.selectionIndex));
    });
  }

  document.addEventListener('click', function(event) {
    var element = event.target;
    var actionKey = '';
    var selectionIndex;
    while (element && element !== document.body) {
      if (element.getAttribute) {
        actionKey = element.getAttribute('data-veyviz-action') || '';
        var rawIndex = element.getAttribute('data-veyviz-selection-index');
        if (rawIndex !== null && /^\\d{1,3}$/.test(rawIndex)) selectionIndex = Number(rawIndex);
      }
      if (actionKey) break;
      element = element.parentElement;
    }
    var candidate = actions.find(function(action) { return action.key === actionKey; });
    if (candidate) {
      event.preventDefault();
      event.stopPropagation();
      runAction(candidate, selectionIndex);
    }
  }, true);

  function addHotspots() {
    if (!document.body) return;
    actions.forEach(function(action) {
      (action.hotspots || []).forEach(function(spot) {
        var node = document.createElement('button');
        node.setAttribute('aria-label', action.key);
        node.setAttribute('data-veyviz-action', action.key);
        node.className = 'veyviz-hotspot';
        node.style.left = (spot.x * 100) + '%';
        node.style.top = (spot.y * 100) + '%';
        node.style.width = (spot.width * 100) + '%';
        node.style.height = (spot.height * 100) + '%';
        node.style.position = 'absolute';
        node.style.background = 'transparent';
        node.style.border = '0';
        node.style.padding = '0';
        node.style.zIndex = '2147483647';
        node.addEventListener('click', function(event) {
          event.preventDefault();
          event.stopPropagation();
          runAction(action, undefined);
        });
        document.body.appendChild(node);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      bindStableActions();
      addHotspots();
    }, { once: true });
  } else {
    bindStableActions();
    addHotspots();
  }
})();
true;
`;
}

function resolveStableActionBindings(actions: ScreenAction[], screenId: string) {
  const stableMap = RUNTIME_SCREEN_ACTION_SLOTS[screenId];
  if (!stableMap) return [];
  if (RUNTIME_SCREEN_SOURCE_SHA256[stableMap.sourceBundlePath] !== stableMap.sourceSha256) return [];

  const counts = new Map<string, number>();
  return stableMap.slots.flatMap(({ slot, text }) => {
    const action = actions.find((candidate) =>
      (candidate.textTriggers ?? []).some((trigger) => text.includes(normalize(trigger))),
    );
    if (!action) return [];
    const selectionIndex = counts.get(action.key) ?? 0;
    counts.set(action.key, selectionIndex + 1);
    return [{ slot, actionKey: action.key, selectionIndex }];
  });
}

function normalize(value: string) {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function buildScreenStateBridgeScript(state: ScreenStatePayload) {
  const publicStatePayload = JSON.stringify({
    screenId: state.screenId,
    status: state.status,
    resource: state.resource,
    meta: {
      generatedAt: state.meta.generatedAt,
      stale: state.meta.stale === true,
      retryable: state.meta.retryable === true,
    },
  }).replace(/</g, '\\u003c');
  const bindingsPayload = JSON.stringify(buildScreenTextBindings(state)).replace(/</g, '\\u003c');

  return `
(function () {
  var publicState = ${publicStatePayload};
  var bindings = ${bindingsPayload};
  window.__VEYVIZ_MOBILE_SCREEN_STATE__ = publicState;

  function normalize(value) {
    return String(value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  }

  function directText(node) {
    if (!node || !node.childNodes) return '';
    return Array.prototype.map.call(node.childNodes, function(child) {
      return child && child.nodeType === 3 ? child.nodeValue || '' : '';
    }).join(' ');
  }

  function findBindingNode(binding) {
    if (!document || !document.querySelector) return null;
    var existing = document.querySelector('[data-veyviz-binding="' + binding.key + '"]');
    if (existing) return existing;
    if (
      typeof binding.selector === 'string' &&
      binding.selector.length <= 200 &&
      /^[a-z0-9 .#>:+_()-]+$/i.test(binding.selector)
    ) {
      var selected = document.querySelector(binding.selector);
      if (selected) return selected;
    }
    var candidates = Array.prototype.slice.call(
      document.querySelectorAll('h1,h2,h3,h4,p,span,button,a,div')
    ).filter(function(node) {
      if (node.hasAttribute && node.hasAttribute('data-veyviz-binding')) return false;
      var candidate = binding.target === 'direct-text' ? directText(node) : node.textContent;
      return normalize(candidate) === normalize(binding.anchor);
    });
    return candidates[binding.occurrence || 0] || null;
  }

  function setDirectText(node, value) {
    var textNode = Array.prototype.find.call(node.childNodes || [], function(child) {
      return child && child.nodeType === 3 && normalize(child.nodeValue);
    });
    if (textNode) textNode.nodeValue = value;
  }

  bindings.forEach(function(binding) {
    if (!binding || !/^[a-z0-9._-]{1,80}$/i.test(binding.key)) return;
    if (typeof binding.value !== 'string' || binding.value.length > 160) return;
    var node = findBindingNode(binding);
    if (!node || !node.setAttribute) return;
    node.setAttribute('data-veyviz-binding', binding.key);
    if (binding.target === 'direct-text') setDirectText(node, binding.value);
    else node.textContent = binding.value;
  });

  if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
    window.dispatchEvent(new window.CustomEvent('veyviz:mobile-screen-state', { detail: publicState }));
  }
})()
true;
`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
