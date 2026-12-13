/**
 * dist/activity-login.html: the page a player opens in the browser (outside
 * Discord) to finish the EVE sign-in of a Discord Activity.
 *
 * It shows whose Discord account asked, sends the player on to EVE, and says
 * "return to Discord" afterwards. English and Chinese; the other interface
 * languages see English. The page is self-contained and holds no secret: the
 * request is named in its address and checked by the service.
 */
import { LOCALES } from '../js/i18n.js';

const TEXT = {
  en: {
    title: 'Sign in to the FITDLE Activity',
    ask: 'You are signing in to the FITDLE Discord Activity for the Discord user “{name}”.',
    warn: 'If you did not just press the sign-in button inside Discord, close this page.',
    go: 'Continue with EVE Online',
    done: 'Signed in. Return to Discord: the Activity continues by itself.',
    expired: 'This sign-in request has expired or was already used. Return to Discord and press sign in again.',
    loading: 'Checking the sign-in request…',
    failed: 'The service could not be reached. Try again in a moment.',
  },
  zh: {
    title: '登录 FITDLE 活动',
    ask: '你正在为 Discord 用户“{name}”登录 FITDLE 的 Discord 活动。',
    warn: '如果不是你刚刚在 Discord 里点了登录，请关闭此页。',
    go: '用 EVE Online 登录',
    done: '已登录，请回到 Discord：活动会自己继续。',
    expired: '这个登录请求已过期或已被使用。请回到 Discord 重新点登录。',
    loading: '正在检查登录请求……',
    failed: '无法连接服务，请稍后再试。',
  },
};

export function renderActivityLoginPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#05080c">
<meta name="color-scheme" content="dark">
<meta name="robots" content="noindex">
<title>FITDLE</title>
<style>
body { margin: 0; padding: 32px 16px; background: #05080b; color: #cbd8e2; font: 16px/1.6 system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
main { max-width: 520px; margin: 0 auto; padding: 8px 22px 22px; border: 1px solid #263743; background: #0d151d; }
h1 { font-size: 20px; letter-spacing: .04em; }
.warn { color: #d7a34a; }
a.go { display: inline-block; margin-top: 10px; padding: 9px 18px; border: 1px solid #55b7d4; color: #cbd8e2; background: #12303f; text-decoration: none; }
[hidden] { display: none; }
</style>
</head>
<body>
<main>
<h1 id="title">FITDLE</h1>
<p id="message"></p>
<p id="warn" class="warn" hidden></p>
<a id="go" class="go" hidden></a>
</main>
<script>
(function () {
  const texts = ${JSON.stringify(TEXT)};
  const known = ${JSON.stringify(LOCALES)};
  const normalize = (value) => {
    const base = String(value || '').toLowerCase().split(/[-_]/)[0];
    return known.includes(base) ? base : null;
  };
  let locale = null;
  try { locale = normalize(localStorage.getItem('fitdle:v1:lang')); } catch {}
  for (const candidate of navigator.languages || [navigator.language]) locale = locale || normalize(candidate);
  const text = texts[locale === 'zh' ? 'zh' : 'en'];
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.getElementById('title').textContent = text.title;
  document.title = 'FITDLE — ' + text.title;
  const message = document.getElementById('message');
  const warn = document.getElementById('warn');
  const go = document.getElementById('go');
  const params = new URLSearchParams(location.search);
  const link = params.get('link') || '';
  if (params.has('done')) {
    message.textContent = text.done;
  } else if (!/^[\\w-]{8,64}$/.test(link)) {
    message.textContent = text.expired;
  } else {
    message.textContent = text.loading;
    fetch('/api/v1/activity/link/' + encodeURIComponent(link) + '/info', { headers: { Accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((info) => {
        if (!info || info.status !== 'pending') {
          message.textContent = text.expired;
          return;
        }
        message.textContent = text.ask.replace('{name}', info.discordName);
        warn.textContent = text.warn;
        warn.hidden = false;
        go.textContent = text.go;
        go.href = '/api/v1/auth/eve/start?link=' + encodeURIComponent(link);
        go.hidden = false;
      })
      .catch(() => { message.textContent = text.failed; });
  }
})();
</script>
</body>
</html>
`;
}
