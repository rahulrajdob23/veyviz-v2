import type { ScreenAction, ScreenDefinition } from './types';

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

export function buildNavigationBridgeScript(actions: ScreenAction[]) {
  const payload = JSON.stringify(actions);

  return `
(function () {
  var actions = ${payload};
  var RN = window.ReactNativeWebView;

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

  function runAction(action) {
    if (!action) return;
    if (action.behavior === 'back') {
      send({ type: 'back' });
      return;
    }
    if (action.behavior === 'disabled' || !action.target) {
      send({ type: 'disabled', reason: action.note || action.key });
      return;
    }
    send({ type: 'navigate', target: action.target });
  }

  document.addEventListener('click', function(event) {
    var element = event.target;
    var candidate = null;
    while (element && element !== document.body) {
      var text = element.innerText || element.textContent || (element.getAttribute && element.getAttribute('aria-label'));
      candidate = actionFromText(text);
      if (candidate) break;
      element = element.parentElement;
    }
    if (candidate) {
      event.preventDefault();
      event.stopPropagation();
      runAction(candidate);
    }
  }, true);

  function addHotspots() {
    if (!document.body) return;
    actions.forEach(function(action) {
      (action.hotspots || []).forEach(function(spot) {
        var node = document.createElement('button');
        node.setAttribute('aria-label', action.key);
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
          runAction(action);
        };
        document.body.appendChild(node);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addHotspots);
  } else {
    addHotspots();
  }
})();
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
