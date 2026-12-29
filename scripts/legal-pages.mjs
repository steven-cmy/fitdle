/**
 * Terms of Service and Privacy Policy: dist/terms.html and dist/privacy.html.
 *
 * The documents exist in English and Chinese; the other interface languages see
 * the English text under a note in their own language. Each page is
 * self-contained, so it also works without the app, its data or scripts.
 *
 * The privacy text describes what the code does. Change it, and UPDATED, in the
 * same commit as any change to what is stored, logged, kept or requested.
 */
import { LEGAL_NOTICES } from '../js/legal-copy.js';
import { LOCALES } from '../js/i18n.js';

export const LEGAL_PAGES = ['terms', 'privacy'];
export const LEGAL_LANGS = ['en', 'zh'];
const UPDATED = '2026-12-12';

/** Shown above the English text to readers of the other interface languages. */
export const ENGLISH_ONLY_NOTES = {
  de: 'Diese Seite gibt es nur auf Englisch und Chinesisch. Unten steht die englische Fassung.',
  es: 'Esta página solo está disponible en inglés y chino. A continuación se muestra la versión en inglés.',
  fr: 'Cette page n’existe qu’en anglais et en chinois. La version anglaise figure ci-dessous.',
  ja: 'このページは英語版と中国語版のみです。以下は英語版です。',
  ko: '이 페이지는 영어와 중국어로만 제공됩니다. 아래는 영어 버전입니다.',
  ru: 'Эта страница есть только на английском и китайском языках. Ниже приведена английская версия.',
};

// A section is [heading, blocks]; a string is a paragraph, an array a list.
// {site}, {issues} and {notice} are replaced by the renderer.
const DOCUMENTS = {
  terms: {
    en: {
      title: 'Terms of Service',
      intro: 'These terms apply to your use of the FITDLE service at {site} (the “service”). By using it you accept them. If you do not accept them, please do not use it.',
      sections: [
        ['The service', [
          'FITDLE is a free puzzle game about EVE Online killmails. It offers trainee play without an account and, where the deployment provides it, signing in with EVE Online (EVE SSO) for the Daily puzzle, recorded results and multiplayer rooms. It can also be opened as a Discord Activity, where, if the deployment provides it, you sign in with EVE Online through your browser.',
        ]],
        ['Unofficial fan project', [
          '{notice}',
          'Discord is a trademark of Discord Inc. FITDLE is not affiliated with or endorsed by Discord.',
          'The FITDLE source code is available under the MIT license. That license does not cover EVE Online material, including game data, images and fonts.',
        ]],
        ['Accounts', [
          'Signing in uses EVE SSO; FITDLE never receives your EVE password. An account is tied to the character name. A renamed or transferred character starts a new account. Your use of EVE SSO and EVE Online remains subject to the terms of their owner.',
        ]],
        ['Acceptable use', [
          'When using the service, do not:',
          [
            'break the law or infringe other people’s rights;',
            'harass, threaten or impersonate anyone, or post illegal, hateful or abusive content in room names, chat or elsewhere;',
            'attack, overload, probe or disrupt the service, or get around its limits or access controls;',
            'automate requests in a way that burdens the service or the third-party services it depends on;',
            'cheat in multiplayer in a way that spoils the game for others.',
          ],
          'Other players in a room see your character name, portrait, score and chat messages. The maintainer may limit or remove access, rooms or records in case of abuse or when needed to protect the service.',
        ]],
        ['Provided as is', [
          'The service is provided “as is” and “as available”, without warranties of any kind. Game data and killmails come from third parties and may be wrong, incomplete or unavailable. The service may be interrupted, and results, statistics, rooms or accounts may be lost.',
        ]],
        ['Limitation of liability', [
          'To the extent the law allows, the maintainer and contributors are not liable for any indirect, incidental or consequential damage, or for loss of data, arising from your use of the service or your inability to use it. Nothing in these terms limits liability or consumer rights that the law does not allow to be limited.',
        ]],
        ['Minors', [
          'If you are a minor under the law where you live, use the service only with the permission of a parent or guardian. Do not sign in if you are below the minimum age required for EVE Online, Discord or similar services where you live.',
        ]],
        ['Changes and ending', [
          'The service and these terms may change, and the service may be suspended or shut down, at any time and without notice. The date at the top shows the current version. Continuing to use the service after a change means you accept the new terms. You can stop using it at any time.',
        ]],
        ['Applicable law', [
          'These terms are subject to the mandatory laws that apply to you, including consumer protection law in your country of residence. If one provision is invalid, the others remain in force.',
        ]],
        ['Contact', [
          'Questions, abuse reports and rights holder requests: open an issue at {issues}. Issues are public, so do not include passwords, tokens or other sensitive information.',
        ]],
      ],
    },
    zh: {
      title: '服务条款',
      intro: '本条款适用于你使用 {site} 上的 FITDLE 服务（以下称“本服务”）。使用本服务即表示接受本条款；如不接受，请不要使用。',
      sections: [
        ['服务内容', [
          'FITDLE 是一个以 EVE Online 击杀报告为题材的免费猜谜游戏。无需账号即可进行见习练习；在提供该功能的部署上，可以通过 EVE Online 单点登录（EVE SSO）游玩每日题目、记录战绩和使用多人房间。本服务也可以作为 Discord 活动打开；在提供该功能的部署上，活动中可以通过浏览器用 EVE Online 登录。',
        ]],
        ['非官方粉丝作品', [
          '{notice}',
          'Discord 是 Discord Inc. 的商标。FITDLE 与 Discord 没有隶属关系，也未获其认可。',
          'FITDLE 的源代码以 MIT 许可证发布。该许可证不涵盖 EVE Online 的素材，包括游戏数据、图片和字体。',
        ]],
        ['账号', [
          '登录通过 EVE SSO 完成，FITDLE 不会获得你的 EVE 密码。账号按角色名区分，角色改名或转移后会成为新账号。你使用 EVE SSO 和 EVE Online 仍须遵守其权利人的条款。',
        ]],
        ['使用规范', [
          '使用本服务时不得：',
          [
            '违反法律或侵犯他人权利；',
            '骚扰、威胁或冒充他人，或在房间名、聊天等处发布违法、仇恨或辱骂内容；',
            '攻击、过载、探测或干扰本服务，或绕过其限制和访问控制；',
            '以自动化方式发送请求，给本服务或其依赖的第三方服务造成负担；',
            '在多人游戏中作弊，破坏他人体验。',
          ],
          '同一房间的其他玩家可以看到你的角色名、头像、分数和聊天内容。出现滥用或为保护服务所需时，维护者可以限制或移除访问权限、房间或记录。',
        ]],
        ['按现状提供', [
          '本服务按“现状”和“现有可用状态”提供，不作任何形式的保证。游戏数据和击杀报告来自第三方，可能有错误、缺失或无法获取。服务可能中断，战绩、统计、房间或账号数据可能丢失。',
        ]],
        ['责任限制', [
          '在法律允许的范围内，维护者和贡献者不对因使用或无法使用本服务造成的任何间接、附带或后果性损害，以及数据丢失承担责任。本条款不限制法律规定不得限制的责任或消费者权利。',
        ]],
        ['未成年人', [
          '如果按你所在地的法律你是未成年人，请在父母或监护人同意后使用本服务。如果未达到当地对 EVE Online、Discord 或同类服务要求的最低年龄，请不要登录。',
        ]],
        ['变更与终止', [
          '本服务和本条款可能随时变更，服务也可能随时暂停或关闭，恕不另行通知。页首日期表示当前版本。变更后继续使用即表示接受新条款。你可以随时停止使用。',
        ]],
        ['适用法律', [
          '本条款受对你适用的强制性法律约束，包括你居住国家或地区的消费者保护法律。个别条款无效不影响其他条款的效力。',
        ]],
        ['联系方式', [
          '问题、滥用举报和权利人请求：请在 {issues} 提交 issue。issue 是公开的，请不要写入密码、令牌或其他敏感信息。',
        ]],
      ],
    },
  },
  privacy: {
    en: {
      title: 'Privacy Policy',
      intro: 'This policy explains what the FITDLE service at {site} stores and sends. The maintainer’s online deployment runs on a self-managed server (Unraid) and is delivered through Cloudflare; a static copy without accounts is hosted on GitHub Pages. Anyone may run their own copy of the open-source code; its operator is responsible for how that copy handles data.',
      sections: [
        ['Without signing in', [
          'Trainee play creates no account and no game record on a FITDLE server. Your browser keeps local data (see below), and the usual technical logs of the servers that deliver the pages still apply.',
        ]],
        ['Signing in with EVE SSO', [
          'Only the basic publicData permission is requested. From the verified sign-in the service uses three values: your character name, your character ID, and the “owner” value that tells whether the character moved to another EVE account. It stores:',
          [
            'the character name (as shown and in a normalised form used as the account key);',
            'the character ID, used to show your official portrait and to recognise the account;',
            'a SHA-256 hash of the owner value, not the value itself;',
            'the times the account was created and last signed in.',
          ],
          'The access token is used once to verify who you are and is not stored. Your password, e-mail address, corporation, alliance, assets, wallet and in-game messages are not collected.',
          'If a sign-in shows that the character name now belongs to another character or owner, the old account and its records are kept under a random key that no sign-in can reach, its sessions end, and a new, empty account starts.',
        ]],
        ['Game records', [
          'The service database (SQLite) holds:',
          [
            'your solo runs: mode, game day, target, guesses, number of attempts, result, and start, finish and elapsed times;',
            'rooms: a snapshot with room code and settings, players’ character names and IDs, colours, connection state and scores, and a salted hash of the room password if one is set;',
            'Arbitration rooms: for each round, the account key of the player who gave the clues, which clues were published, guess counts and scores; for each finished turn, the room code, target and scores by temporary room player ID;',
            'anonymous difficulty counters per killmail and ship, containing no player, room or run;',
            'puzzle targets: public killmail data from zKillboard, including the victim’s character, corporation and alliance IDs. Attacker lists are removed.',
          ],
          'Room chat is passed to the players in the room and is not saved. Request limits are counted in memory only.',
        ]],
        ['Cookies', [
          'Only two cookies are set by the service, both needed for signing in; they are not used for advertising or tracking.',
          [
            'fitdle_session: keeps you signed in for up to 7 days. The database holds only a hash of it.',
            'fitdle_sso: ties a sign-in to the browser that started it, for up to 10 minutes.',
          ],
          'Signing in inside a Discord Activity sets no session cookie: see “Discord Activity”.',
        ]],
        ['Data in your browser', [
          'The site uses localStorage with names starting “fitdle:v1:”: language, font and display settings; the setting for killmails without a fit; puzzle progress; guesses not yet delivered to the service; and short-lived caches of public data (targets, zKillboard responses, names, item names and insurance prices). Some of these entries include your character name. They stay on your device; you can remove them by clearing the site data in your browser. Inside a Discord Activity the page also keeps its sign-in token in sessionStorage (entry “fitdle:v1:activity-session”), which is not kept after the Activity is closed.',
        ]],
        ['Server logs', [
          'The service logs requests for operation and troubleshooting: IP address, host, request method, path without the query string, status and response time, plus errors and basic room connection diagnostics. Paths may contain game run or room identifiers. Query strings, which can carry sign-in codes, are left out, as is the identifier of an Activity sign-in request in the path, and character names, chat, cookies and tokens are not deliberately written to these logs. These logs, IP addresses included, appear only in the runtime output of the service. The maintainer’s online deployment does not retain them: they are not saved for later use.',
        ]],
        ['Third-party services', [
          'Your browser loads some data directly from other services, which therefore receive your IP address, browser details, usually the address of this site, and what is requested:',
          [
            'EVE SSO (CCP / Fenris Creations): sign-in, and the sign-in button image;',
            'EVE ESI and the SDE API: names, item data and insurance prices;',
            'the EVE image server: ship and item images, logos and character portraits;',
            'zKillboard: killmails and ship statistics, including a killmail you choose.',
          ],
          'The server itself also contacts EVE SSO to verify sign-ins, zKillboard to choose targets and GitHub to update ship usage figures. For sign-ins in a Discord Activity it also contacts Discord (see “Discord Activity”).',
          'Cloudflare carries the traffic of the maintainer’s online deployment and may add its Cloudflare Insights script, which measures page visits and performance. GitHub hosts the static copy and receives the requests made to it. Each of these services processes data under its own privacy policy and may do so in other countries.',
        ]],
        ['Discord Activity', [
          'Discord’s embedded app SDK connects the Activity to the Discord client and opens external links: when you follow such a link there, its address is passed to Discord. Requests made inside the Activity pass through Discord’s proxy. The page address contains Discord launch parameters, including identifiers of the Activity instance and the channel; request logs leave query strings out. Discord handles data under its own privacy policy.',
          'Without signing in, the Activity does not ask for Discord authorisation and does not collect or store your Discord identity, messages, voice or server data.',
          'Where the deployment provides it, you can sign in with EVE inside the Activity. Then:',
          [
            'the Activity asks Discord for the “identify” permission, and the service uses it once to learn which Discord account is signing in (its ID and display name). The Discord access token is not stored. The display name is shown to you on the confirmation page and is kept only in memory until that sign-in request ends (10 minutes at most);',
            'the service asks Discord which channel the Activity runs in and who takes part, so that only participants can enter, and so that everyone in the same channel can be put in the same room. It keeps the Discord ID and the channel only as keyed hashes, and the Activity instance identifier, in memory while you are signed in. A room of a channel stores a hash of the channel with its snapshot until the room is removed;',
            'you sign in with EVE in your own browser, opened from the Activity. The Activity then receives a token. It keeps the token in the session storage of its frame and sends it with its requests; the service keeps only a hash of it in memory. No cookie is set;',
            'the token ends after 3 minutes without activity, after 12 hours at most, when you sign out, or when the service restarts. Your results are recorded under your character like any other sign-in.',
          ],
        ]],
        ['Why data is used and whether it is shared', [
          'Data is used to sign you in, run the game and rooms, show your results, tune difficulty and protect the service. It is not sold or used for advertising. Apart from what other players see in rooms and the third-party services described above, it is disclosed only if the law requires it.',
        ]],
        ['Retention', [
          [
            'Sign-in sessions expire after 7 days; unfinished sign-ins after 10 minutes. Signing out deletes the current session. A sign-in inside a Discord Activity lasts until 3 minutes without activity, 12 hours at most, signing out or a restart of the service; an unfinished Activity sign-in request expires after 10 minutes.',
            'Random runs you replace before starting are deleted; the stored puzzle of a finished run is removed after about two days, while the run record itself stays.',
            'Room snapshots are removed after about two hours without changes; the room of a Discord channel is removed as soon as its last player leaves.',
            'Per-killmail difficulty counters are removed after 60 days without play by default.',
            'Accounts, run records, Arbitration records, per-ship counters and Daily targets are kept without a fixed end date.',
          ],
        ]],
        ['Access and deletion', [
          'There is no self-service account deletion. To ask for access to, correction of or deletion of your data, open an issue at {issues}. Issues are public: state only your character name and the request, and never include passwords or tokens. The maintainer may ask you to show that the character is yours. The maintainer’s online deployment keeps backups of the database on the maintainer’s own server and does not retain server logs.',
        ]],
        ['Minors', [
          'The service is not directed at children and does not ask for anyone’s age. If you are a minor, use it only with the permission of a parent or guardian. A parent or guardian can request deletion as described above.',
        ]],
        ['Changes', [
          'This policy may be updated when the service changes. The date at the top shows the current version. Rights you have under the data protection law that applies to you are not affected.',
        ]],
      ],
    },
    zh: {
      title: '隐私政策',
      intro: '本政策说明 {site} 上的 FITDLE 服务保存和发送哪些数据。维护者的在线部署运行在自行管理的服务器（Unraid）上，经由 Cloudflare 提供访问；另有一份不含账号功能的静态版本托管在 GitHub Pages。任何人都可以运行本开源代码的副本，该副本如何处理数据由其运营者负责。',
      sections: [
        ['未登录时', [
          '见习练习不会在 FITDLE 服务器上创建账号或游戏记录。浏览器会保存本地数据（见下文），提供网页的服务器仍会产生常规技术日志。',
        ]],
        ['使用 EVE SSO 登录', [
          '本服务只申请基本的 publicData 权限。从经过验证的登录信息中使用三项内容：角色名、角色 ID，以及用于判断角色是否转移到其他 EVE 账号的“owner”值。保存的内容为：',
          [
            '角色名（显示用原名，以及作为账号键的规范化形式）；',
            '角色 ID，用于显示官方头像和识别账号；',
            'owner 值的 SHA-256 哈希，不保存原值；',
            '账号创建时间和最近一次登录时间。',
          ],
          '访问令牌只用于验证身份一次，不会保存。本服务不收集你的密码、邮箱地址、军团、联盟、资产、钱包或游戏内消息。',
          '如果某次登录表明该角色名现在属于另一个角色或另一个所有者，旧账号及其记录会改存到任何登录都无法访问的随机键下，旧会话结束，并建立一个全新的空账号。',
        ]],
        ['游戏记录', [
          '服务端数据库（SQLite）保存：',
          [
            '单人对局：模式、游戏日、目标、猜测内容、尝试次数、结果，以及开始、结束时间和用时；',
            '房间：包含房间代码和设置、玩家角色名和 ID、颜色、连接状态和分数的快照；设置了房间密码时保存其加盐哈希；',
            '仲裁房间：每回合出题玩家的账号键、公开了哪些证据、猜测次数和分数；每个结束的题目保存房间代码、目标和按房间临时玩家 ID 记录的分数；',
            '按击杀报告和舰船统计的匿名难度计数，不含玩家、房间或对局信息；',
            '题目数据：来自 zKillboard 的公开击杀报告，包括受害者的角色、军团和联盟 ID，攻击者列表会被删除。',
          ],
          '房间聊天只转发给房间内的玩家，不会保存。请求频率限制只在内存中计数。',
        ]],
        ['Cookie', [
          '本服务只设置两个登录所需的 Cookie，不用于广告或跟踪。',
          [
            'fitdle_session：保持登录状态，最长 7 天。数据库只保存它的哈希。',
            'fitdle_sso：把一次登录绑定到发起它的浏览器，最长 10 分钟。',
          ],
          '在 Discord 活动中登录不设置会话 Cookie，详见“Discord 活动”。',
        ]],
        ['浏览器中的数据', [
          '本网站使用以“fitdle:v1:”开头的 localStorage 项目：语言、字体和显示设置；是否包含无装配击杀报告的设置；解题进度；尚未送达服务端的猜测；以及公开数据的短期缓存（目标、zKillboard 响应、名称、物品名称和保险价格）。其中部分项目包含你的角色名。这些数据留在你的设备上，清除浏览器中本网站的数据即可删除。在 Discord 活动中，页面还会把登录令牌放在 sessionStorage（项目“fitdle:v1:activity-session”）里，关闭活动后不再保留。',
        ]],
        ['服务器日志', [
          '为运行和排查故障，服务端记录请求日志：IP 地址、主机名、请求方法、不含查询参数的路径、状态码和响应时间，以及错误信息和基本的房间连接诊断。路径中可能包含对局或房间标识。可能带有登录授权码的查询参数不会记录，路径中活动登录请求的标识也不会记录，也不会有意把角色名、聊天内容、Cookie 或令牌写入这些日志。这些日志（包括 IP 地址）只出现在服务的运行时输出中。维护者的在线部署不保留日志，不做持久保存。',
        ]],
        ['第三方服务', [
          '浏览器会直接向其他服务加载部分数据，这些服务因此会收到你的 IP 地址、浏览器信息、通常还有本网站地址以及请求的内容：',
          [
            'EVE SSO（CCP / Fenris Creations）：登录和登录按钮图片；',
            'EVE ESI 和 SDE API：名称、物品数据和保险价格；',
            'EVE 图片服务器：舰船和物品图片、标志和角色头像；',
            'zKillboard：击杀报告和舰船统计，包括你自行选择的击杀报告。',
          ],
          '服务端自身还会访问 EVE SSO 以验证登录、访问 zKillboard 以选取目标、访问 GitHub 以更新舰船使用数据。为 Discord 活动中的登录，服务端还会访问 Discord（见“Discord 活动”）。',
          '维护者在线部署的流量经由 Cloudflare，Cloudflare 可能在页面中加入用于统计访问量和性能的 Cloudflare Insights 脚本。静态版本由 GitHub 托管，对它的请求由 GitHub 接收。上述服务按各自的隐私政策处理数据，处理地点可能位于其他国家或地区。',
        ]],
        ['Discord 活动', [
          'Discord 嵌入式应用 SDK 负责让活动与 Discord 客户端建立连接并打开外部链接：在活动中点击外部链接时，链接地址会交给 Discord。活动内发出的请求会经过 Discord 的代理。页面地址带有 Discord 的启动参数，其中包括活动实例和频道的标识；请求日志不记录查询参数。Discord 按其自身的隐私政策处理数据。',
          '不登录时，活动不请求 Discord 授权，不收集或保存你的 Discord 身份、消息、语音或服务器数据。',
          '在提供该功能的部署上，可以在活动里用 EVE 登录。此时：',
          [
            '活动会向 Discord 请求“identify”权限，服务端只用它一次，来确认是哪个 Discord 账号在登录（其 ID 和显示名）。Discord 访问令牌不会保存。显示名只在确认页上显示给你，只在内存中保留到该登录请求结束（最长 10 分钟）；',
            '服务端会向 Discord 查询活动所在的频道和参与者，以便只有参与者能进入，并把同一频道的人放进同一个房间。Discord ID 和频道只以带密钥的哈希形式保存，活动实例标识只在你登录期间保存在内存中。频道房间的快照里保存频道的哈希，直到该房间被移除；',
            '你在自己的浏览器里完成 EVE 登录，该浏览器由活动打开。之后活动会收到一个令牌，把它放在自己框架的会话存储中并随请求发送；服务端只在内存中保存它的哈希。不设置 Cookie；',
            '令牌在 3 分钟没有活动、最长 12 小时、你退出登录或服务重启时失效。你的战绩和其他登录方式一样记在你的角色名下。',
          ],
        ]],
        ['数据用途与共享', [
          '数据用于让你登录、运行游戏和房间、显示战绩、调整难度和保护服务。不出售数据，也不用于广告。除房间内其他玩家可见的内容和上述第三方服务外，仅在法律要求时披露。',
        ]],
        ['保留期限', [
          [
            '登录会话 7 天后过期，未完成的登录 10 分钟后过期。退出登录会删除当前会话。在 Discord 活动中的登录在 3 分钟没有活动、最长 12 小时、退出登录或服务重启时结束；未完成的活动登录请求 10 分钟后过期。',
            '尚未开始就被替换的随机对局会删除；已结束对局保存的题目内容约两天后移除，对局记录本身保留。',
            '房间快照在约两小时没有变化后移除；Discord 频道的房间在最后一名玩家离开时立即移除。',
            '按击杀报告统计的难度计数默认在 60 天无人游玩后移除。',
            '账号、对局记录、仲裁记录、按舰船统计的计数和每日目标没有固定的删除期限。',
          ],
        ]],
        ['查询与删除', [
          '目前没有自助删除账号的功能。如需查询、更正或删除你的数据，请在 {issues} 提交 issue。issue 是公开的，请只写角色名和请求内容，不要写密码或令牌。维护者可能要求你证明该角色属于你。维护者的在线部署会在维护者自己的服务器上备份数据库，但不保留服务器日志。',
        ]],
        ['未成年人', [
          '本服务并非面向儿童，也不询问任何人的年龄。未成年人请在父母或监护人同意后使用。父母或监护人可以按上述方式申请删除。',
        ]],
        ['政策变更', [
          '服务发生变化时本政策可能更新，页首日期表示当前版本。你依据所适用的数据保护法律享有的权利不受影响。',
        ]],
      ],
    },
  },
};

const OTHER = { terms: 'privacy', privacy: 'terms' };
const LABELS = {
  en: { updated: 'Last updated', back: 'Back to FITDLE' },
  zh: { updated: '最后更新', back: '返回 FITDLE' },
};

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function body(kind, lang, { siteUrl, issuesUrl }) {
  const doc = DOCUMENTS[kind][lang];
  const link = (href) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(href.replace(/^https?:\/\//, ''))}</a>`;
  const text = (value) => escapeHtml(value)
    .replace('{notice}', () => escapeHtml(LEGAL_NOTICES[lang]))
    .replace('{site}', () => link(siteUrl))
    .replace('{issues}', () => link(issuesUrl));
  const block = (item) => (Array.isArray(item)
    ? `<ul>${item.map((line) => `<li>${text(line)}</li>`).join('')}</ul>`
    : `<p>${text(item)}</p>`);
  const label = LABELS[lang];
  return `<article lang="${lang === 'zh' ? 'zh-CN' : lang}" data-doc="${lang}" data-title="${escapeHtml(doc.title)}">
<h1>${escapeHtml(doc.title)}</h1>
<p class="updated">${label.updated}: ${UPDATED}</p>
<p>${text(doc.intro)}</p>
${doc.sections.map(([heading, blocks]) => `<h2>${escapeHtml(heading)}</h2>\n${blocks.map(block).join('\n')}`).join('\n')}
<nav class="more"><a data-app href="./">${label.back}</a><a data-keep href="${OTHER[kind]}.html">${escapeHtml(DOCUMENTS[OTHER[kind]][lang].title)}</a></nav>
</article>`;
}

/**
 * One page. Without scripts both languages are shown. The script shows one,
 * following the app's language, and inside a Discord Activity keeps the query
 * Discord opened the frame with on links that stay in the frame and loads the
 * module that opens the other links through Discord.
 */
export function renderLegalPage(kind, { siteUrl, canonicalUrl = siteUrl, issuesUrl }) {
  const site = String(siteUrl).replace(/\/+$/, '');
  const canonical = String(canonicalUrl).replace(/\/+$/, '');
  const title = `FITDLE — ${DOCUMENTS[kind].en.title}`;
  const description = `${DOCUMENTS[kind].en.title} / ${DOCUMENTS[kind].zh.title} — FITDLE`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#05080c">
<meta name="color-scheme" content="dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(`${canonical}/${kind}`)}">
<link rel="icon" href="assets/brand/favicon.svg" type="image/svg+xml">
<style>
body { margin: 0; padding: 24px 16px 48px; background: #05080b; color: #cbd8e2; font: 15px/1.65 system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
main { max-width: 760px; margin: 0 auto; }
a { color: #55b7d4; overflow-wrap: anywhere; }
.langs { display: flex; gap: 14px; justify-content: flex-end; font-size: 13px; }
.langs a[aria-current] { color: #cbd8e2; text-decoration: none; }
.note { padding: 9px 12px; border: 1px solid #3a5565; border-left: 3px solid #d7a34a; background: #0d151d; }
article { margin-top: 12px; padding: 4px 22px 18px; border: 1px solid #263743; background: #0d151d; }
article + article { margin-top: 20px; }
h1 { font-size: 22px; letter-spacing: .04em; }
h2 { margin-top: 26px; padding-top: 12px; border-top: 1px solid #263743; font-size: 16px; }
.updated { color: #7e94a2; font-size: 13px; }
li { margin: 4px 0; }
.more { display: flex; flex-wrap: wrap; gap: 8px 22px; margin-top: 28px; }
[hidden] { display: none; }
</style>
</head>
<body>
<main>
<div class="langs"><a href="#en" data-lang="en" lang="en">English</a><a href="#zh" data-lang="zh" lang="zh-CN">简体中文</a></div>
<p class="note" hidden></p>
${LEGAL_LANGS.map((lang) => body(kind, lang, { siteUrl: site, issuesUrl })).join('\n')}
</main>
<script>
(function () {
  const notes = ${JSON.stringify(ENGLISH_ONLY_NOTES)};
  const known = ${JSON.stringify(LOCALES)};
  const normalize = (value) => {
    const base = String(value || '').toLowerCase().split(/[-_]/)[0];
    return known.includes(base) ? base : null;
  };
  let locale = null;
  try { locale = normalize(localStorage.getItem('fitdle:v1:lang')); } catch {}
  for (const candidate of navigator.languages || [navigator.language]) locale = locale || normalize(candidate);
  const note = document.querySelector('.note');
  const show = () => {
    const asked = location.hash.slice(1);
    const chosen = asked === 'en' || asked === 'zh' ? asked : null;
    const lang = chosen || (locale === 'zh' ? 'zh' : 'en');
    for (const doc of document.querySelectorAll('[data-doc]')) {
      doc.hidden = doc.dataset.doc !== lang;
      if (!doc.hidden) document.title = 'FITDLE — ' + doc.dataset.title;
    }
    for (const link of document.querySelectorAll('[data-lang]')) {
      if (link.dataset.lang === lang) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    note.hidden = Boolean(chosen) || !notes[locale];
    note.textContent = notes[locale] || '';
    note.lang = locale || 'en';
  };
  addEventListener('hashchange', show);
  show();
  if (new URLSearchParams(location.search).has('frame_id')) {
    for (const link of document.querySelectorAll('[data-app], [data-keep]')) {
      link.href = link.getAttribute('href') + location.search;
    }
    import('./js/activity.js')
      .then((activity) => activity.startActivityLinks())
      .catch(() => console.warn('Discord links are unavailable'));
  }
})();
</script>
</body>
</html>
`;
}
