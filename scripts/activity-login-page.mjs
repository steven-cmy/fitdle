/**
 * dist/activity-login.html: the page a player opens in the browser (outside
 * Discord) to finish the EVE sign-in of a Discord Activity.
 *
 * It shows whose Discord account asked, sends the player on to EVE, and says
 * "return to Discord" afterwards. English and Chinese; the other interface
 * languages see English. The page is self-contained and holds no secret: the
 * request is named in its address and checked by the service. "Continue" first
 * asks the service to note the confirmation for this browser (an HttpOnly
 * cookie); without it the service sends the player back here.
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
    unfinished: 'The sign-in was not finished. You can try again.',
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
    unfinished: '登录未完成，可以重试。',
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
button.go { margin-top: 10px; padding: 9px 18px; border: 1px solid #55b7d4; color: #cbd8e2; background: #12303f; font: inherit; cursor: pointer; }
button.go:disabled { opacity: .6; cursor: default; }
[hidden] { display: none; }
</style>
</head>
<body>
<main>
<h1 id="title">FITDLE</h1>
<p id="notice" class="warn" role="status" hidden></p>
<p id="message"></p>
<p id="warn" class="warn" hidden></p>
<button id="go" class="go" type="button" hidden></button>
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
  const notice = document.getElementById('notice');
  const message = document.getElementById('message');
  const warn = document.getElementById('warn');
  const go = document.getElementById('go');
  const say = (value) => { notice.textContent = value; notice.hidden = !value; };
  const expired = () => {
    say('');
    warn.hidden = true;
    go.hidden = true;
    message.textContent = text.expired;
  };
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
          expired();
          return;
        }
        message.textContent = text.ask.replace('{name}', info.discordName);
        warn.textContent = text.warn;
        warn.hidden = false;
        go.textContent = text.go;
        go.hidden = false;
        if (params.has('failed')) say(text.unfinished);
      })
      .catch(() => { message.textContent = text.failed; });
    go.addEventListener('click', () => {
      go.disabled = true;
      fetch('/api/v1/auth/eve/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ link }),
      })
        .then((response) => {
          if (response.ok) location.assign('/api/v1/auth/eve/start?link=' + encodeURIComponent(link));
          else if (response.status === 404) expired();
          else throw new Error('refused');
        })
        .catch(() => { go.disabled = false; say(text.failed); });
    });
    // Coming back with the browser's back button shows this page as it was left.
    addEventListener('pageshow', () => { go.disabled = false; });
  }
})();
</script>
</body>
</html>
`;
}
