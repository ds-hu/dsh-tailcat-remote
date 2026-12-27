<p align="center">
  <img src="docs/assets/character.jpg" width="560" alt="猫耳少女抱着像素猫玩偶，身后的屏幕上显示 tailscale up">
</p>

<p align="center"><sub>形象图与图标由 gpt-image-2.6 创作。</sub></p>

<h1 align="center">远程访问 · Remote Access</h1>

<p align="center">
  <strong>用 tailcat 把 DeepSeek Harness 带到任何网络，不用开公网端口，不用改入站防火墙。</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ds-hu/dsh-tailcat-remote"><img alt="npm" src="https://img.shields.io/npm/v/@ds-hu/dsh-tailcat-remote?color=0F766E"></a>
  <a href="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/desktop-profile.yml"><img alt="Desktop profile" src="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/desktop-profile.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-0F766E"></a>
  <a href="README.en.md">English</a>
</p>

---

## 它解决什么

DeepSeek Harness 默认只在本机监听。想从笔记本、手机或另一台电脑打开同一个界面，通常要公网端口、端口转发或一层反向代理。

远程访问把这件事收进一个插件：Host 负责托管 `tailcat` 进程和一条 tailnet-only 的本地门卫，客户端用 Easy DSH 扫码，或者拿 tailcat 地址加一行命令。同一份插件同时适用 `dsh web` 的 **web profile** 与桌面版（Electron）使用的 **desktop profile**。

<p align="center">
  <img src="docs/screenshots/12-sidebar-page.png" alt="侧栏入口打开的三段式控制台：总览/设置/诊断三间房、本机 Harness 与客户端之间的尾线、高亮的二维码入口和默认遮罩的配对票根" width="860">
</p>

<p align="center">
  <img src="docs/screenshots/15-keeper.png" alt="看家卡：形象图圆形头像、玫瑰蝴蝶结、像素猫与「猫猫看家」说明" width="720">
</p>

## 能带来什么

- **一个地址，跨网络进入。** 不开公网端口，`tailcat` 走 DERP 中继或直连，浏览器最终访问客户端自己的 `127.0.0.1`。
- **扫码或复制即可配对。** 地址默认遮罩为长串 `*`，点“显示地址”才展开；复制按钮始终复制完整值。票根上先用高亮的一行点开二维码，推荐客户端 Easy DSH 一扫就进。
- **额外端口映射。** “隧道与身份”抽屉可以把更多 loopback 端口或 Unix socket 映射进隧道，每行一个 `virtual:target`；door 端口保留，重复/冲突会被拒绝。tailcat 的 `ssh`、`files`、`exec`、`exit-node`、`perf`、`all` 等服务模式故意不开放，避免把整机网络、任意命令或文件系统交给地址持有者；需要时直接用 tailcat CLI。
- **三间房，一页只做一件事。** 总览回答“现在能不能进、怎么进”；设置用五个折叠抽屉管理 tailcat 开关，每个抽屉单独保存；诊断把运行事实、安装器、连接历史和日志收进角落。字段旁标注来源（配置文件 / 面板）和影响（重启 / 会变地址）。
- **白名单限制谁能连。** 默认只有地址这一把钥匙；添加客户端公钥后，未授权设备在 tailcat 握手阶段就被拒绝。
- **地址可换，进程可管。** 在 **设置 → 远程访问** 里启动、停止、重启、轮换地址，查看中继区域、最近连接、拒绝记录和错误信息。轮换时可固定到指定区域或 DERP 主机。
- **中继可自带，地址格式可选。** 可选填 DERP map URL，用自己经常更换的中继；稳定密钥下短地址和已配对设备不受影响，留空则沿用原有 map（profile 配置或官方）。需要客户端零配置时改用内嵌中继的完整地址。
- **侧边栏入口可关。** 默认在侧边栏的面板列表里留一行快捷入口，点开就是同一个页面；「自动化与界面」抽屉的开关能直接关掉它，设置里的入口始终保留，刷新页面生效。
- **第一次访问自动进入。** 第一次打开远程地址时没有 DSH 登录页：门卫会为本 Host 与当前远程 authority 签发一个随机的 HttpOnly 能力 cookie 并 303 到 `./`，之后的请求靠它通过。远程浏览器不是 DSH 的登录/设备会话，DSH 本机的 Token 登录仍然存在；远程 URL 里也不会出现 token。
- **本机与远程同一页。** 页面本身通过 DSH 的 owner API 工作，在本机操作和远程操作一致。

<p align="center">
  <img src="docs/screenshots/06-settings-light.png" alt="设置房间：隧道与身份、中继、地址与区域、访问与凭据、自动化五个折叠抽屉，每个抽屉独立保存并标注影响" width="860">
</p>

## 安装

需要 **DSH 0.4.0-rc.1 或更新的 0.4.x** 和 **Node 24.22.3+（24.x）或 26.13.1+**（见 `package.json` 的 `engines`）。

0.8.0 起不再支持 DSH 0.3.x；仍在 0.3.x 上的 Host 请继续使用 0.7.0。

把插件装进 web profile：

```sh
dsh plugin --profile web add @ds-hu/dsh-tailcat-remote
```

`dsh plugin add` 会安装包，并把条目同步进该 profile 的 `dsh.profile.bundles`；不需要手动编辑清单。装好后重启 `dsh web`。也可以在 **插件管理** 里安装这个 bundle，效果相同。

### 桌面版（Electron 桌面应用）

桌面版运行的是名为 `desktop` 的 profile（`$DSH_HOME/profiles/desktop`）。它在 Web 应用的两个 bundle 之外还包含私有的 `@deepseek-ai/dsh-desktop-host`（由桌面应用提供，不要自行安装或删除），桌面宿主还会在 `runProfile` 之后安装 `DesktopAuthentication`。它只监听 `127.0.0.1` 上由系统分配的**随机端口**，插件在运行时读取这个端口，**不需要任何端口配置**。

1. 先打开一次桌面版，让它初始化 `desktop` profile，然后**完全退出**（Windows 上要从托盘图标退出）。
2. 把插件装进 desktop profile，任选一种：
   - **推荐**：在桌面版的 **插件管理** 里按包名安装 `@ds-hu/dsh-tailcat-remote`。应用会完成 pnpm 安装、把包同步进目标 profile 的 `dsh.profile.bundles`，并按提示重启生效。
   - **手动**：编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`，在 `dependencies` 与 `dsh.profile.bundles` 里各加一项：

     ```json
     {
       "dependencies": { "@ds-hu/dsh-tailcat-remote": "^0.8.0" },
       "dsh": {
         "profile": {
           "bundles": [
             "@deepseek-ai/dsh-base",
             "@deepseek-ai/dsh-web-app",
             "@deepseek-ai/dsh-desktop-host",
             "@ds-hu/dsh-tailcat-remote"
           ]
         }
       }
     }
     ```

     然后在 `%USERPROFILE%\.dsh\profiles\desktop` 里运行 `pnpm install`，再打开桌面版。

     用 npm 全局安装的 `dsh` 会拒绝 `--profile desktop`；桌面版自带的 `dsh` 命令（如果在应用里安装过）允许这个 profile，并且会像 `dsh plugin add` 一样把包同步进目标 profile 的 `dsh.profile.bundles`。手动编辑 `package.json` 的路径仍需自己补上 `dsh.profile.bundles` 这一项并运行 `pnpm install`。
3. 打开 **设置 → 远程访问**，按下面的步骤安装 tailcat、出示地址；客户端 `tailcat forward` 后即可访问。

**桌面版使用须知**

- **关闭窗口不等于退出。** Windows 上关闭窗口后应用继续在系统托盘运行，远程访问保持可用；从托盘退出应用才会结束 Host，隧道随之断开。
- **地址不变，重连即可。** 桌面版升级会重启 Host，隧道短暂中断；保存的 tailcat 密钥不变，客户端用同一个地址重新 `tailcat forward` 就行。Host 重启也会更换门卫能力，远程浏览器重新打开入口地址即可取得新的。
- **远程访问看到的是普通 Web 界面。** 桌面专属能力（Browser 侧边栏标签、系统文件对话框、平台账号登录）只在桌面窗口内可用。
- **不是多用户隔离。** 桌面窗口和远程浏览器共享同一个 Host 和同一个 agent 会话；所有远程浏览器共用门卫的一个能力和一个 owner Peer，而不是 DSH 登录会话，所以 DSH 的设备管理看不到它们。只把地址给信任的人。

### tailcat 会自动安装

重启 `dsh web` 后打开 **设置 → 远程访问**。如果 Host 还没有 tailcat，页面会显示安装卡片：

- **Linux / Windows**：点 **一键安装 tailcat**。插件会按 `process.arch` 选择 tailcat 官方 v0.8.0 release 资产，下载后用官方 `checksums.txt` 校验 SHA-256，再解压到 `$DSH_HOME/tailcat-remote/bin/`。不修改系统 `PATH`。
- **macOS**：如果 Host 有 Homebrew，点同一个按钮会先更新 Homebrew，再安装/升级 tailcat（需要 0.8.0 或更新），然后把可执行文件复制到受管目录。Intel Mac 没有现成 bottle，Homebrew 会从源码构建，可能比 Apple Silicon 慢几分钟。没有 Homebrew 时，页面会给出明确提示和手动安装链接。
- **已经自己安装过 tailcat**：插件启动时会检查 `PATH`，以及 `/opt/homebrew/bin`、`/usr/local/bin`、`/usr/bin` 等常见位置。检测到就直接使用，不会下载，也不会覆盖你的安装。诊断区会显示可执行文件来源和版本。
- **其他平台或架构**：自动安装不可用时，按 [tailcat 安装说明](https://github.com/tailscale/tailcat#install) 手动安装（需要 0.8.0 或更新），再用 `binaryPath` 指向它。`binaryPath` 的优先级高于受管安装。

<p align="center">
  <img src="docs/screenshots/13-install-banner.png" alt="缺少 tailcat 时的总览：异常状态、安装提示与去安装按钮；配对票根保持占位而不是报错" width="860">
</p>

受管安装只在点击按钮时发生：插件不会在后台静默下载，也不把各平台二进制塞进 npm 包。

> 自动安装只针对 **Host 端**的 tailcat 服务进程。推荐客户端 Easy DSH 自带隧道，不必另装 tailcat；只有走手动转发时，客户端才需要 tailcat，本插件不包含客户端程序。

## 使用

1. 重启 Harness，打开 **设置 → 远程访问**，停在 **总览**。
2. 如果提示「没有找到 tailcat」，到 **诊断** 里点 **安装受管版本**；否则确认状态是 **在线**，地址已经出现（默认遮罩，点「显示地址」查看）。首次启动要生成保存密钥并探测 DERP 区域，可能需要一分钟。
3. 在客户端安装推荐客户端 [Easy DSH](https://github.com/ds-hu/easy-dsh/releases)；也可以手动装 tailcat 后用浏览器。
4. 在票根上点高亮的 **显示二维码**，用 Easy DSH 扫码；或复制地址，在 Easy DSH 的「插件连接」里粘贴。开了白名单时，先把客户端的 `nodekey:` 公钥加进 **设置 → 远程访问** 的 **访问与凭据** 抽屉。
5. 隧道稳定后在 Easy DSH 里打开。没有 Easy DSH 时，用票根里的 **手动转发** 命令：

   ```sh
   tailcat forward tc… 18080:13080
   ```

   再用浏览器打开 `http://127.0.0.1:18080/`；第一次打开会自动取得门卫能力（一个 HttpOnly cookie），不经过 DSH 登录页；所有使用同一 authority 的远程浏览器共享这个能力。

<p align="center">
  <img src="docs/screenshots/03-qr-light.png" alt="票根展开二维码：高亮的「隐藏二维码」行在手动转发命令之上，二维码旁边写着推荐用 Easy DSH 扫码" width="720">
</p>

### 自定义 DERP map（可选）

默认使用 tailcat 官方中继，留空时插件行为与之前完全一致。如果国内中继经常更换、没有稳定域名，可以在 **设置 → 远程访问** 的 **中继** 抽屉填入 DERP map URL：

- **地址稳定优先**：保存只重启隧道读取新 map（若隧道在运行），不会重新生成 tailcat 密钥；稳定密钥模式下已配对设备继续使用原地址。
- **map 必须包含当前密钥的中继区域**（诊断区的“中继区域”）。例如当前是 `304`，map 里就要有 RegionID `304`；区域不匹配时 tailcat 无法建立隧道，插件会恢复上一个 map。
- 地址仍是短地址，只引用区域 ID。客户端必须设置同一个 map：

  ```sh
  TAILCAT_DERPMAP_URL=https://relay.example.com/derpmap.json \
    tailcat forward tc… 18080:13080
  ```

  也可以先 `tailcat --derpmap-url=… resolve tc…` 换成自包含地址再转发。Windows PowerShell 用 `$env:TAILCAT_DERPMAP_URL="…"`。
- 二维码只编码地址，不含 map URL；扫码客户端仍要设置 `TAILCAT_DERPMAP_URL`。
- 客户端也必须能访问这个 URL；中继变化只改 map JSON，不改插件。HTTP map 可被篡改，生产建议 HTTPS。

一个最小 map 形状：

```json
{
  "Regions": {
    "304": {
      "RegionID": 304,
      "RegionCode": "cn",
      "RegionName": "CN",
      "Nodes": [{ "Name": "304a", "RegionID": 304, "HostName": "derp-cn.example.com" }]
    }
  }
}
```

把 `RegionID` 换成当前密钥的区域 ID，节点换成你的中继；`HostName` 可以填域名或 IP，`RegionCode` / `RegionName` 只是显示标签。要保留官方中继作为兜底，就在同一份 JSON 里同时保留官方 region（地址仍只钉一个 region）。

## 推荐客户端

不想在客户端设备上手动装 tailcat、跑 `tailcat forward` 时，可以直接用这两个客户端连接：

- **[Easy DSH](https://github.com/ds-hu/easy-dsh)** — DSH 的非官方 Flutter 客户端，覆盖 Android、iOS、macOS、Windows 和 Linux。在「远程连接 → 插件连接（推荐）」里扫码或粘贴面板上的 `tc…` 地址，内置的 tailcat 隧道会完成穿透，链路上实时显示是直连还是中继。服务器开了白名单时，先把客户端的 `nodekey:` 公钥加进面板。
- **[Cuplivo](https://github.com/cuplivo/cuplivo)** — Kelivo 的社区分支，一个跨平台 LLM 客户端。把远程 DSH 作为助手添加，通过本插件发布的 tailcat 地址打开它的 WebUI；同一个客户端里还能放别的模型。

两者都是第三方项目，与 DeepSeek 没有隶属或背书关系；安装包、平台支持和版本要求以各自仓库为准。

## 安全

`tailcat` 地址就是一份凭据。没有白名单时，拿到地址的人就能通过门卫；第一次访问会自动得到与这个 Host 和远程 authority 绑定的随机能力 cookie。所有使用同一远程 authority 的远程浏览器共享这个能力和一个 owner Peer；它们不是 DSH 的登录/设备会话，DSH 的设备管理不会列出它们，也无法按 DSH 会话注销。真正的访问控制是 tailnet 地址加客户端公钥白名单。

- 给地址配白名单：客户端运行 `tailcat genkey --client --key=client-default`，把打印的公钥加进页面。
- 更换地址后，旧地址立即失效；门卫能力不会随地址轮换，要等 Host 或插件重载才换新。DSH 的设备/会话管理既不列出、也不能注销这些远程浏览器；要收回访问请移除客户端公钥、收紧白名单、停止隧道，或重载 Host/停用插件。
- 不要直接暴露 3080。在 Linux/macOS 上，插件只让 tailcat 通过一条 0600 的 Unix socket 访问 door；Windows 没有 tailcat Unix-socket 支持，默认使用仅绑定 `127.0.0.1` 的 TCP 端口，仍不对局域网或公网开放。
- 如果 Web listener 是 HTTPS，door 会拒绝启动（`door-tls-unsupported`）；door 是明文 HTTP 的远程端点，不终止 TLS。
- 桌面版没有额外的网络暴露：Host 仍只监听 `127.0.0.1` 的随机端口，door 在 Windows 上仍只绑定 `127.0.0.1:13080`。但桌面版通常常驻托盘，意味着隧道默认长期在线；从托盘退出应用即撤销这条访问路径。

完整威胁模型、限制和检查清单见 [安全说明](docs/SECURITY.md)。

## 文档

- [设计意图与边界](docs/SCOPE.md)：只做哪两件事、哪些偏离被有意保留、改代码前的检查。
- [技术说明](docs/TECHNICAL.md)：door、supervisor、请求路径、生命周期、失败模式。
- [Host ↔ 面板契约](docs/CONTRACT.md)：JSON API、状态字段、错误码。
- [安全说明](docs/SECURITY.md)：信任边界、凭据、轮换、已知限制。
- [NOTICE](NOTICE)：tailcat、共享核心 `tailcat-webui`，以及形象图/图标的来源与第三方归属。

## 许可

MIT，见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
