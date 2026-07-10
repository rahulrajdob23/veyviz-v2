import type { ScreenAction, ScreenDefinition, ScreenStatePayload } from './types';
import { buildScreenTextBindings } from './screenStateBindings';
import { RUNTIME_SCREEN_HTML } from './runtimeScreenAssets.generated';

const defaultAssetBaseUrl = 'http://localhost:3000/mobile-preview/stitch';
const assetBaseUrl =
  process.env.EXPO_PUBLIC_STITCH_ASSET_BASE_URL ?? defaultAssetBaseUrl;

function joinUrl(base: string, path: string) {
  const normalizedBase = base.replace(/\/+$/, '');
  const normalizedPath = path.replace(/^\/+/, '');
  return `${normalizedBase}/${normalizedPath}`;
}

export function buildExactScreenSource(screen: ScreenDefinition) {
  if (screen.asset.kind === 'missing') {
    return {
      html: buildMissingAssetHost(screen),
      baseUrl: 'about:blank',
    };
  }

  const assetUrl = joinUrl(assetBaseUrl, screen.asset.sourceBundlePath);

  if (screen.asset.kind === 'html') {
    const runtimeHtml = RUNTIME_SCREEN_HTML[screen.asset.sourceBundlePath];
    if (runtimeHtml) return { html: runtimeHtml, baseUrl: assetBaseUrl };
    return { uri: assetUrl };
  }

  return {
    html: buildImageScreenHost(assetUrl, screen.title),
    baseUrl: assetBaseUrl,
  };
}

function buildImageScreenHost(assetUrl: string, title: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<title>${escapeHtml(title)}</title>
<style>
  html, body { margin: 0; padding: 0; background: #000; }
  body { min-height: 100vh; overflow-x: hidden; }
  .screen { display: block; width: 100vw; height: auto; }
  .veyviz-hotspot { position: absolute; background: transparent; border: 0; }
</style>
</head>
<body>
  <img class="screen" src="${assetUrl}" alt="${escapeHtml(title)}" />
</body>
</html>`;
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
  const screenIdPayload = JSON.stringify(screenId);
  const noncePayload = JSON.stringify(nonce);

  return `
(function () {
  var actions = ${payload};
  var screenId = ${screenIdPayload};
  var nonce = ${noncePayload};
  var RN = window.ReactNativeWebView;
  if (window.__VEYVIZ_NATIVE_NAV_BRIDGE__ === nonce) return;
  window.__VEYVIZ_NATIVE_NAV_BRIDGE__ = nonce;

  function normalize(value) {
    return String(value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  }

  function send(message) {
    if (RN && RN.postMessage) {
      RN.postMessage(JSON.stringify(message));
    }
  }

  function actionFromText(text) {
    var normalizedText = normalize(text);
    if (!normalizedText) return null;
    return actions.find(function(action) {
      return (action.textTriggers || []).some(function(trigger) {
        return normalizedText.indexOf(normalize(trigger)) !== -1;
      });
    }) || null;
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

  function tagStaticActions() {
    if (!document.body || !document.querySelectorAll) return;
    var counts = {};
    function tag(node, action) {
      if (!node || !node.getAttribute || !node.setAttribute) return;
      var existing = node.getAttribute('data-veyviz-action');
      if (existing && existing !== action.key) return;
      if (existing) return;
      var index = counts[action.key] || 0;
      counts[action.key] = index + 1;
      node.setAttribute('data-veyviz-action', action.key);
      node.setAttribute('data-veyviz-selection-index', String(index));
    }
    actions.forEach(function(action) {
      (action.selectors || []).forEach(function(selector) {
        if (typeof selector !== 'string' || selector.length > 200) return;
        if (!/^[a-z0-9 .#>:+_(),-]+$/i.test(selector)) return;
        Array.prototype.forEach.call(document.querySelectorAll(selector), function(node) {
          tag(node, action);
        });
      });
    });
    Array.prototype.forEach.call(
      document.querySelectorAll('button, a, [role="button"], [onclick], .cursor-pointer'),
      function(node) {
        if (!node.getAttribute || node.getAttribute('data-veyviz-action')) return;
        var text = node.innerText || node.textContent || node.getAttribute('aria-label');
        var action = actionFromText(text);
        if (!action) return;
        tag(node, action);
      }
    );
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
        node.onclick = function(event) {
          event.preventDefault();
          event.stopPropagation();
          runAction(action, undefined);
        };
        document.body.appendChild(node);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      tagStaticActions();
      addHotspots();
    }, { once: true });
  } else {
    tagStaticActions();
    addHotspots();
  }
})();
true;
`;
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
