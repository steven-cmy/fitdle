# Discord 活动验证：部署步骤和测试清单

这是服务里的一个验证工具，默认关闭。打开后，只有在 Discord 活动里才会进入调试页，用来在真实客户端里回答活动登录方案的 7 个问题。它不读写数据库、不动会话、不碰房间，也不返回或记录令牌和完整 ID。关闭时（默认）这些接口返回 404，首页完全正常。

## 一、部署（Unraid，约 5 分钟）

前提：容器已有 `DISCORD_CLIENT_ID`、`DISCORD_CLIENT_SECRET`、`DISCORD_BOT_TOKEN`，门户已加重定向地址 `https://127.0.0.1`。

1. 发版后拉新镜像并重建容器（和平时升级一样）。
2. 给容器临时加环境变量 `ACTIVITY_DEBUG=1`，Apply。容器日志里会有一行 `ACTIVITY_DEBUG is on`。
3. 自检：浏览器打开 `/activity-debug`，应看到“FITDLE Discord 活动验证”页（浏览器里 SDK 显示 no 是正常的）；站点首页仍是正常的游戏。
4. 在 Discord 里启动 FITDLE 活动：活动打开的地址带有 Discord 的参数，服务会自动转到调试页。
5. 测完把 `ACTIVITY_DEBUG` 删掉，Apply。调试页和接口随之消失，活动恢复正常。

测试期间调试接口对外公开（只回显探测结果，不含令牌），所以别开着过夜。

## 二、每个客户端怎么测

客户端：桌面客户端、网页版 Discord（Chrome）、网页版 Discord（Safari）、iOS、Android。每个客户端按顺序做，页面上的按钮对应下面的步骤。

0. 加入语音频道，启动 FITDLE 活动。页面最上方应写 `SDK: ready` 和平台。如果写 `no (...)`，记下原因，这个客户端的 1、2、6 都做不了，先跳到第 4 步以后能做的。
1. 点 **6 查询活动实例**（授权前）。
2. 点 **1 authorize**。记下有没有弹授权框，用下拉选“弹了/静默”。再点一次 authorize，应该是静默。
3. 再点 **6 查询活动实例**（授权后）。
4. 点 **4 发送探测**。
5. 点 **5 开始**，页面保持在前台等 3 分钟，期间可以做第 6 步。
6. 点 **7 写入新值**，再点 **整页重新加载**，看“值”还在不在；同时看页面顶部那几行：SDK 是否就绪、`referrer`、`params` 写了什么。如果 SDK 没就绪，点 **重新握手**，看是否能就绪，把结果也记下来（这决定活动里整页重新加载后还能不能用 SDK）。
7. 点 **2 打开外部登录页**。记下：有没有“离开 Discord”确认框，手机上打开的是系统浏览器、应用内浏览器还是没反应。在外部页面等约 30 秒，点页面上的 Finish，回到 Discord，等 5 秒，看轮询是否显示 `done`。
8. 完全关闭活动（退出活动，不是切走），再打开，看 7 的“值”是不是空的（`null`）。
9. 选好客户端名称，点 **上传结果**，同时对整个页面截图。上传的结果（不含任何用户或频道的完整 ID）可以在 `/api/v1/activity-debug/reports` 看到。

只做一次的：用第二个 Discord 账号加入同一个活动，点 6，看 `instanceMask` 和第一个人是否一样，填“第二个人 instance 一样吗”。然后所有人退出，重新启动，点 6，填“全员退出重开后”。

## 三、怎么读结果（通过条件）

| 点 | 通过 | 不通过时怎么办 |
|---|---|---|
| 1 authorize | 返回了 code，`exchange.status` 是 200；第二次 `ms` 很小且没弹框 | 记弹框行为；换令牌失败就看 `exchange` 里的 `step` 和 `discordStatus` |
| 2 openExternalLink | 没有 `openError`；手机打开了系统浏览器 | 记确认框和 `opened` 的值 |
| 3 切出去再回来 | 回来后出现 `done`，`delayAfterDoneMs` 在 4000 以内，`maxGapMs` 没有明显大于 2000，页面没有整页重载（7 里的 `bootsInThisStorage` 没增加） | 轮询被冻结时 `slowGaps` 大于 0，第 8 项加切回前台立刻补查 |
| 4 Authorization 头 | `get` 和 `post` 的 `headerMatchesProbe` 都是 `true` | `headerPresent` 为 `false` 就是代理删了头，停下交给 Steven 决定改用别的方式 |
| 5 WebSocket | `closed` 为空且 `elapsedS` 超过 180，或者 `held180` 为 `true`；`ticks` 至少 18；`rtt` 有值 | 记 `closed.code`、`closed.afterS` |
| 6 活动实例 | `found` 为 `true`，`channelMatchesSdk` 为 `true`，授权后 `userListed` 为 `true` | 记 `status`；`found:false` 且 404 就是接口或令牌不对，停下交给 Steven 决定 |
| 7 sessionStorage | 整页重载后值还在；完全关闭重开后是 `null` | 决定第 8 项令牌要不要放 `sessionStorage` |

判断规则（来自清单）：1、2、4、5、6 在桌面、网页、iOS、Android 都通，才做第 8 项。4 不通或 6 不通就停下，交给 Steven 决定。3 不通不拦第 8 项，改成回到前台立刻补查。7 只决定令牌放不放 `sessionStorage`。

## 四、结果表模板（每格填 通过 / 不通过 / 没测，加一句备注）

| 客户端 | 1 授权 | 2 外链 | 3 回来 | 4 头 | 5 WS | 6 实例 | 7 存储 |
|---|---|---|---|---|---|---|---|
| 桌面客户端 | | | | | | | |
| 网页 Chrome | | | | | | | |
| 网页 Safari | | | | | | | |
| iOS | | | | | | | |
| Android | | | | | | | |

附加记录：第二个人是否同一个 instance：__；全员退出重开后 instance 是否变化：__；授权前 `participantsListed`（授权前这个人是否已在 users 里）：__。
