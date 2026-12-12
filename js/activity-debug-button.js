/**
 * Deployer tool, shown only when the service runs with ACTIVITY_DEBUG=1 (meta
 * feature `activityDebug`) inside an Activity: a small button that opens the
 * verification page above the game. The page reuses this page's SDK object,
 * because Discord answers a handshake only once per frame. The text is not
 * localized on purpose; players never see it.
 */
const BUTTON_ID = 'activity-debug-button';
const OVERLAY_ID = 'activity-debug-overlay';

async function loadPage(overlay, sdk) {
  const html = await (await fetch('/activity-debug', { cache: 'no-store' })).text();
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const style of parsed.querySelectorAll('style')) overlay.append(document.importNode(style, true));
  const root = parsed.getElementById('dbg-root');
  overlay.append(document.importNode(root, true));
  globalThis.fitdleActivitySdk = sdk;
  await import('/activity-debug.js');
}

export function mountDebugButton(sdk) {
  if (document.getElementById(BUTTON_ID)) return;
  const button = document.createElement('button');
  button.id = BUTTON_ID;
  button.type = 'button';
  button.textContent = '调试';
  button.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99999;padding:4px 8px;font:12px system-ui,sans-serif;background:#1d3b57;color:#e6f1fb;border:1px solid #3a6c99;cursor:pointer;opacity:.85';
  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.hidden = true;
  overlay.style.cssText = 'position:fixed;inset:0;z-index:99998;overflow:auto;background:#0b0f14';
  let loaded = false;
  const toggle = async () => {
    overlay.hidden = !overlay.hidden;
    button.textContent = overlay.hidden ? '调试' : '关闭调试';
    if (!overlay.hidden && !loaded) {
      loaded = true;
      try { await loadPage(overlay, sdk); } catch (error) { overlay.textContent = `调试页加载失败：${error?.message || error}`; loaded = false; }
    }
  };
  button.onclick = toggle;
  document.body.append(overlay, button);
  // A reload or a reopen in the middle of the guided test continues by itself.
  let pending = '';
  try { pending = JSON.parse(localStorage.getItem('dbg-state'))?.stage || ''; } catch { /* no saved state */ }
  if (pending.endsWith('-pending')) toggle();
}
