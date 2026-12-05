# 技术说明

这份文档面向维护者，解释远程访问为什么这样拆、请求如何穿过 door、状态放在哪里、失败时会发生什么。用户向的用法见 [README](../README.md)，安全边界见 [SECURITY](./SECURITY.md)，面板与 Host 的 JSON 契约见 [CONTRACT](./CONTRACT.md)。

## 目标与边界

需求只有三件事：

1. 让本机 Harness 的 Web GUI 可以从另一个网络访问；
2. 不开放公网端口，不改动入站防火墙；
3. 用 tailcat 当唯一的传输层，浏览器最终访问的是客户端自己的 `127.0.0.1`。

插件只做服务端：一个 Host 插件、一个设置页、一个配对页。客户端仍然使用 tailcat 自己的 `forward` 命令，本插件不包含客户端程序。

## 为什么是这两层

```
@ds-hu/dsh-tailcat-remote（本包，DSH 专属）
├── Door                Unix socket 上的本地 HTTP 门卫
├── RemoteAccess        把核心接到 DSH 的 door、运行环境与侧栏偏好上
└── sidebar.json        唯一一个 DSH 专属的 UI 偏好
tailcat-webui（npm 依赖，与 DSH 无关）
├── TailcatSupervisor   tailcat serve 进程的生命周期
├── TailcatInstaller    检测系统 tailcat，按需安装受管版本
├── 设备白名单 / 面板设置 / 配对命令 / QR 矩阵
└── 状态快照            两份界面共用的读模型
```

- **Door 是本包自己的**。它是唯一能被 tailcat 访问的本地端点，默认是 `$DSH_HOME/tailcat-remote.sock`，权限 0600；`tailcat serve` 把虚拟端口 13080 映射到它。它不做自己的鉴权，而是把请求交给 DSH 的 `connection` 服务判断。这样远程访问与本地访问共用同一套 cookie、Host/Origin 校验和 owner 语义。把 door 留在插件里，是因为它依赖 DSH 的 `webServer`、`connection` 和 Host token；独立包不认识这些概念。
- **tailcat 本身归 `tailcat-webui` 核心**。supervisor、安装器、白名单、设置、配对命令、QR 矩阵、状态快照都在这个 npm 依赖里，和独立命令行界面用的是同一份代码。本包不再保存一份私有实现，避免两份“看起来一样”的 tailcat 逻辑各自漂移。
- **RemoteAccess 是接线层**。它把 door 的目标、`door.start` 的 ready 钩子、DSH Web 端口防绕过校验、运行环境（`surface`）和侧栏偏好交给核心，再把核心快照包成面板一直使用的契约。串行化队列也在核心里，页面连续点击不会产生两个 tailcat 进程。

Linux/macOS 默认不把 13080 开在 TCP 上。TCP `127.0.0.1` 仍对同机所有进程可见，Unix socket 的 0600 权限更小；tailcat 能在同机直接连 socket，不需要 TCP。Windows 上 tailcat 没有 Unix-socket 目标支持，因此默认改用回环 TCP；两端都只绑定 `127.0.0.1`。

## 两个 profile：web 与 desktop

同一份插件跑在两类 Host 上，差别只在 Host 怎么启动，不在传输层：

| | `dsh web`（web profile） | 桌面应用（desktop profile） |
| --- | --- | --- |
| profile 目录 | `$DSH_HOME/profiles/web` | `$DSH_HOME/profiles/desktop` |
| bundle | `dsh-base` + `dsh-web-app` | 同左（桌面应用自己初始化） |
| 启动方式 | `dsh web` | `runProfile({ profile: 'desktop', args: ['--no-open', '--host', '127.0.0.1', '--port', '0'] })` |
| Web 监听端口 | 默认 3080 | **系统分配的随机端口** |
| 谁来打开页面 | 本机浏览器 | Electron 窗口；远程浏览器则走 door |

**端口不是插件的事。** door 的转发目标来自 `ctx.webServer.port`，每次请求现取现用（`Door#target()`），启动时只等“端口出现”（`waitForWebPort()`，20 秒上限）。桌面 Host 用 `--port 0` 由系统分配端口，因此重启桌面应用后端口会变，而 door 不需要重启或改配置：下一个请求自然指向新端口。tailcat 侧永远只看到 door 的固定虚拟端口 13080，随机端口被完全藏在 Host 内部。

**运行环境只影响文案。** `src/surface.js` 读一次 `ctx.get('profileContext')?.name`，把它作为 `surface.profile` 放进快照。面板据此显示桌面版徽标、托盘说明和诊断行；door、白名单、cookie 铸造、tailcat argv 都与这个值无关。`profileContext` 不存在时（单测、手搭的 Cordis 树）该字段是 `null`，插件照常工作。

**桌面专属行与本插件无关。** `profileContext.name === 'desktop'` 会打开上游的 desktop 专属行（产品遥测、Browser 侧边栏、账号的 `desktopPlatform`）。它们只是同一棵 Loader 树里的兄弟行；本插件不注入其中任何一个，也不假设它们存在。反过来，客户端插件的 platform 只区分 `web` 与终端之类，桌面版与 web 共用 `web`，所以 `dsh.client.platform: "web"` 在两边都会加载。

**远程浏览器拿到的是普通 Web 页面。** 桌面窗口加载的是打包的 `dsh-app://` 文档，带 Electron 的 `dshDesktopBoot` 注入；远程浏览器请求的是 Host 自己 serve 的 `index.html`，走正常的 `__DSH_BOOT__` 注入路径。两条路径共用同一套客户端插件图和同一套 DSH 会话机制；远程入口没有登录页，由 door 自动认领 cookie，所以远程访问不需要第二套前端。

**桌面应用没有为远程访问增加任何东西。** Host 仍然只监听回环地址；door 在 Windows 上仍然是 `127.0.0.1:13080` 的 TCP，在 macOS/Linux 上仍然是 0600 的 Unix socket。差别只在进程生命周期：关闭桌面窗口默认不退出应用，隧道会继续运行；从托盘退出才结束 Host。

## 一次远程请求的路径

```mermaid
sequenceDiagram
  autonumber
  participant B as 客户端浏览器
  participant F as tailcat forward
  participant T as tailcat serve（本机）
  participant D as Door（Unix socket）
  participant C as DSH Connection
  participant W as DSH Web / API

  B->>F: GET http://127.0.0.1:18080/
  F->>T: tailcat 隧道（DERP 或直连）
  T->>D: 13080 -> $DSH_HOME/tailcat-remote.sock
  D->>C: requestRejection(head)
  C-->>D: undefined（没有 cookie，需要认领）
  D->>C: authorizeIndex(req, res)
  C-->>D: 303 + Set-Cookie(authority=127.0.0.1:18080)
  D-->>B: 303 Location: ./ + Set-Cookie
  B->>D: GET /（携带 cookie）
  D->>W: 原样转发，保留 Host
  W-->>B: HTML / JS / WebSocket 升级
```

关键点：

- **只在 `GET /` 且没有 `?token=` 时尝试认领**。这是 DSH 原本的登录入口；其它路径直接原样转发。`?token=` 必须继续走 DSH 本身，避免插件截获一次性 token。
- **cookie 的 authority 是客户端看到的 `127.0.0.1:18080`**，不是 Host 进程的 `127.0.0.1:3080`。DSH 的 cookie 名由 authority 派生；door 必须让 DSH 在“远程视角”下发 cookie，因此它能重放 `authorizeIndex` 的 303 和 `Set-Cookie`，而不是自己造 cookie。
- **原始字节转发**：door 解析完 HTTP 头后，把已读字节与后续字节一起 `pipe` 到上游，Host 头保持客户端视角。WebSocket 的 `Upgrade` 也是同一条路。不经过 Node 的 HTTP server，避免 `Host` 被重写、`Upgrade` 被吞掉。
- **不把 token 放进浏览器地址**。token 只在 Host 内部用于认领；远程浏览器看到的是 303 到 `./` 和 HttpOnly cookie。

## 生命周期

1. Host 插件激活，`RemoteAccess.start()` 调用核心的 `activate()`；`autoStart` 打开时，核心在启动 tailcat 前先调用 door 的 ready 钩子，把 door 拉起来。
2. Door 在 Linux/macOS 监听 Unix socket，在 Windows 监听 `127.0.0.1:<port>`。Unix socket 路径已存在且可连接时，说明另一个实例还在用，door 报错；若是上次崩溃留下的死文件，door 在确认不可连接后删除并重建。
3. 可执行文件解析：显式 `binaryPath` 优先；默认值时先看受管目录 `$DSH_HOME/tailcat-remote/bin/tailcat`，再看 `subprocess.resolveExecutable` 解析的 PATH 和常见包管理器位置。失败会进入 `error` 状态，并在面板显示安装提示。
4. 保存密钥：`stable` 模式检查 `<user config>/tailcat/keys/<keyName>.private.json`，不存在就运行一次 `tailcat genkey`。`regionMode: auto` 传 `--fixed-region`（把当时最近的 region 写进密钥），`explicit` 传 `--region=<ID/code/name>`，`hosts` 传 `--region=<host1,host2>`；`psk: false` 额外传 `--psk=false`。`ephemeral` 模式传 `--key=new`，每次启动换地址。
5. 启动：socket 模式为 `tailcat [--verbose] --json --key=… [--derp-map-url=…] serve --log [--full-address] [--psk=false] [--hybrid] [--allow=…] 13080:<socket>[,<virtual>:<target>…]`；TCP 模式把 door 目标换成 `<port>:127.0.0.1:<port>`。旧默认配置不产生新参数，命令行与 v0.2.x 一致。
6. 上线：stdout 的 `{"listenAddr":"tc…"}` 或 stderr 的 `Server listening …` 任一线索都会把状态置为 `online`；面板开始显示地址和二维码。
7. 退出：意外退出且 `restartEnabled` 时按指数退避重启，连续失败达到 `maxRestartAttempts` 后停在 `error`；主动停止不重启。
8. 安装：面板点“一键安装 tailcat”后，`RemoteAccess.installTailcat()` 串行排队，先停掉当前隧道（如果存在），下载/校验/解压/探测，原子替换受管可执行文件，再按原来的 `desired` 状态恢复隧道。安装失败会恢复旧进程。
9. 停用插件时先停 tailcat，再关 door 并删除 socket 文件。

`RemoteAccess` 用一个 promise 队列串行化 `start/stop/restart/rotate/saveSettings/saveDerpMapUrl/saveDevices/install`，所以页面的重复点击不会产生两个 tailcat 进程、两次设置写入或两个并发下载。读取快照不走队列。

### 受管安装的优先级

1. 配置了非默认 `binaryPath`：完全按配置解析，一键安装会拒绝执行，避免“装了但没用上”。
2. 默认 `binaryPath` 且受管目录里有可执行文件：使用受管版本。
3. 否则使用 PATH 或常见安装位置（例如 macOS 的 Homebrew 前缀、Linux 的 `/usr/local/bin`）里的系统 tailcat；若探测到版本低于 0.8.0，则拒绝启动并提示升级或安装受管副本。

因此，用户之前自己安装的 tailcat 会被直接使用；只有用户在面板点击安装后，才产生受管副本。

## 状态与文件

| 位置 | 内容 | 谁写 |
| --- | --- | --- |
| `$DSH_HOME/tailcat-remote.sock` | door 的 Unix socket，模式 0600（Windows 使用回环 TCP） | Door |
| `$DSH_HOME/tailcat-remote/devices.json` | 设备公钥白名单，模式 0600，原子替换 | tailcat-webui 核心 |
| `$DSH_HOME/tailcat-remote/preferences.json` | 面板偏好（`derpMapUrl`、面板显式改过的 tailcat `settings`），模式 0600，原子替换；缺失/损坏按默认值 | tailcat-webui 核心 |
| `$DSH_HOME/tailcat-remote/sidebar.json` | 仅 DSH 使用的侧栏入口开关，模式 0600，原子替换；缺失/损坏按“显示”处理 | RemoteAccess |
| `$DSH_HOME/tailcat-remote/bin/tailcat[.exe]` | 受管可执行文件，模式 0755，原子替换 | tailcat-webui 核心安装器 |
| `$DSH_HOME/tailcat-remote/bin/tailcat.json` | 受管版本、来源、校验值、安装时间，模式 0600 | tailcat-webui 核心安装器 |
| `<user config>/tailcat/keys/<keyName>.private.json` | tailcat 保存的服务器密钥；路径按 Go `os.UserConfigDir`：Linux XDG/.config、macOS `Application Support`、Windows `%AppData%` | tailcat 自己 |
| `<user config>/tailcat/keys/<client>.private.json` | 客户端身份密钥（在客户端机器） | tailcat 自己 |

白名单是运行时状态，不是 Config。这样页面保存设备时不必改 profile patch，也不会触发插件重载；代价是它需要自己负责文件权限与损坏恢复。

## 配置项

所有字段都有默认值，通常不需要改。需要改时在 bundle row 的 `config` 里写。

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `binaryPath` | `tailcat` | PATH 名或绝对路径。默认值允许受管安装；显式路径优先，且会禁用在页面里覆盖它。 |
| `port` | `13080` | tailcat 隧道内的虚拟端口，不是本机监听端口。 |
| `listen` | Linux/macOS 为 `socket`，Windows 为 `tcp` | `socket` 使用 0600 Unix socket；`tcp` 绑定 `127.0.0.1:<port>`，并以 `<port>:127.0.0.1:<port>` 显式映射，避免 localhost 解析到 IPv6。tailcat 在 Windows 不支持 Unix socket 目标，所以 Windows 默认走回环 TCP。 |
| `socketPath` | 空 | 空表示 `$DSH_HOME/tailcat-remote.sock`。 |
| `keyName` | `dsh-tailcat` | 保存密钥名；带 `/` 时按路径处理。 |
| `addressMode` | `stable` | `stable` 重启不变；`ephemeral` 每次启动换地址。面板可覆盖。 |
| `derpMapUrl` | 空 | 自定义 DERP map 的默认 URL；空表示用 tailcat 的。面板的 `preferences.derpMapUrl` 非空时优先，否则回退到这里。 |
| `regionMode` | `auto` | 生成/轮换稳定密钥时如何选 region：`auto` 把当时最近的 region 写进密钥；`explicit` 用 `regionValue` 的 ID/code/name；`hosts` 用逗号分隔的 DERP 主机名。面板可覆盖。 |
| `regionValue` | 空 | `explicit` / `hosts` 模式的值；面板在“中继与地址”页配置。 |
| `psk` | `true` | 是否在地址里包含 WireGuard 预共享密钥。关闭会缩短地址但降低安全；默认保持开启。面板可覆盖。 |
| `hybrid` | `false` | 实验性混合后量子握手；必须同时开启 `psk`，且客户端要支持。面板可覆盖。 |
| `fullAddress` | `false` | 打印内嵌 DERP 节点的完整地址；客户端不再需要 map。面板可覆盖。 |
| `verbose` | `false` | 传 `--verbose`，stderr 更详细；诊断区显示尾部。面板可覆盖。 |
| `extraTargets` | `[]` | 额外的 `virtual:target` 映射，例如 `8080:localhost:8080`、`8022:unix:/run/app.sock`；最多 32 条，不能复用 door 端口，也不能回环指向 DSH Web 监听端口（会绕过 door）。面板的“隧道与身份”页逐行编辑。 |
| `autoStart` | `true` | Host 激活时是否自动起隧道。 |
| `logAccess` | `true` | 传 `--log`，面板显示最近连接与拒绝。 |
| `restartEnabled` | `true` | 意外退出后是否自动重启。 |
| `maxRestartAttempts` | `10` | 连续重启上限。 |
| `restartBaseDelayMs` | `500` | 首次退避；之后翻倍。 |
| `restartMaxDelayMs` | `30000` | 单次退避上限。 |

`addressMode: ephemeral` 与 `autoStart` 同时开启时，每次 Host 重启地址都会变化；想用二维码长期配对就用 `stable`，需要换地址时在面板点“更换地址”。`psk`、`hybrid`、`fullAddress`、`keyName` 也属于会改变地址的字段；`extraTargets`、`verbose`、`logAccess` 只重启隧道，不改地址。

### 中继 map 的优先级与地址稳定性

有效 map 的来源按顺序是：面板偏好 `preferences.derpMapUrl`、profile 配置 `derpMapUrl`、tailcat 官方 map。面板留空即回退到配置；两者都空时不传 `--derpmap-url`，命令行与 v0.2.x 完全一致。`configView` 只暴露 `customDerpMap` 布尔值，不把 URL 写进 `config`，因为它属于面板运行状态。

`fullAddress: true` 是 map 的替代方案：地址本身内嵌当前 DERP 节点，客户端不再需要 `TAILCAT_DERPMAP_URL`；代价是地址更长，且节点列表会随地址一起变化。面板在“中继与地址”页明确区分短地址与完整地址。

自定义 map 采用短地址方案：地址只引用 region ID，不在地址里携带中继列表。保存 map 时 **绝不调用 `genkey`**，稳定密钥的地址因此不变；若隧道在运行，插件停掉进程再用同一把密钥和新的 `--derpmap-url` 重启，并等地址重新出现（30 秒）。自定义 map 必须包含当前密钥的 region；漏掉时 tailcat 无法建立隧道，插件把偏好回滚到上一个 map 并重启旧 map，错误返回给页面。要换 region 只能显式点“更换地址”，那是另一条会覆盖密钥的路径。

## 设置页

页面本体是 `settings.section` 里的一个 section：id `tailcat-remote`，`order: 30`（排在 Agent 预设之后），`locale: 'tailcat-remote'` 拿到注入的 `t`；导航图标是同 id 的 `settings.section.icon`。这一份注册是无条件的——设置里永远能进。

侧边栏的面板列表另有一行快捷入口，是 **Host 面板偏好** 而不是部署配置：`sidebar.json` 的 `sidebarEntry`，默认开，页面里“自动化”页的开关直接改它。它单独成文件，因为 `preferences.json` 由共享核心持有；把 DSH 专属字段混进去会让独立包读写一份它不认识的状态。开时客户端额外注册 `sidebar.panellist` 的一行（同 id、同图标、`order: 30`）；`main` 页面（`key: 'tailcat-remote'`，`locale: tailcat-remote`）无条件注册，所以关掉入口、或旧布局还记着这个面板时，页面仍然可被选中，不会留下空白画布。两处是同一个 `RemoteSection`；`main` 的那一份套在 `.tcr-page` 里，由它负责整页高度和滚动，而设置里的那一份什么都不接管。

页面是“信号台”而不是卡片墙：非概览页顶部一条实时状态带（相位、区域、启停/刷新），概览页把状态直接放进隧道线；下面一条通道栏把设置分成六页。设置页每页只有一张带分隔线的 sheet，概览页则是“隧道线 + 配对卡片”：

- **概览**：隧道线与配对（地址遮罩/显示、二维码、本地 URL、客户端 map 提示）。安装卡片只在 tailcat 缺失时出现；运行事实在诊断页。
- **隧道与身份**：地址模式、保存密钥名、只读 door 端口、额外端口映射。每行保存 `virtual:target`，校验端口范围、重复和 door 端口冲突。
- **中继与地址**：自定义 DERP map（独立保存，不换密钥）、短/完整地址格式、下次换地址的区域、两步确认的“更换地址并应用区域”。
- **访问与凭据**：设备白名单 textarea（独立保存）、PSK、混合后量子握手、访问日志、详细日志。
- **自动化**：Host 启动后自动启动、异常退出重启、最大连续重启次数、退避基数和上限、侧边栏入口。
- **状态与诊断**：只读运行事实、安装器、警告、stderr 尾部与最近连接；后两者默认折叠。

字段旁的小标签只标记两类影响：`面板覆盖`（该字段已覆盖配置文件；未标记的字段继续跟随配置）和 `需重启` / `会变地址`。页面顶部有一行来源图例。只有改动所在的页出现保存栏，保存成功才清除 dirty；`preferences.settings` 只写显式改过的键，`null` 表示删除覆盖、回到配置。`regionMode` / `regionValue` / `autoStart` / 重启策略不需要重启：区域只在下次显式换地址时读取，`autoStart` 在下次 Host 启动时读取，重启策略每次退出时读取。地址相关的保存失败时 Host 恢复上一组覆盖并重启旧设置，页面保留草稿但下一次轮询会显示回滚后的生效值。

“中继来源”独立保存：输入可选 DERP map URL，保存走 `derpMap` 动作。页面展示 `relay.source`（面板 / 配置 / 官方），自定义且 `needsClientMap` 时给出客户端需要设置的 `TAILCAT_DERPMAP_URL=…`；`fullAddress` 时显示“客户端无需 map”；`http://` 会告警。保存按钮只在有改动时可用，失败时 Host 回滚偏好，下一次轮询显示旧值。

设置面板的内容列拥有滚动和水平内边距，所以页面自己不设高度、不设 `overflow`，只描述这一列里的内容。面板宽 800，内容列约 560px，因此通道栏在设置里是横向滚动条；`main` 页面宽度足够时变成左侧竖向导航。诊断页的两块 `<details>` 默认关闭，状态与配对留在第一屏。

页面只做显示与动作，不持有业务状态：

- 每 2.5 秒 `GET /api/tailcat-remote`，页面隐藏时暂停；
- 动作 `POST` 同一路径，成功后用响应里的快照立即刷新；
- 二维码由 Host 生成矩阵，客户端只把矩阵转成一条 SVG path，避免把 56KB 的 QR 生成器再打包进客户端；
- 地址默认遮罩，点“显示”才展开；另外提供显示地址、二维码、本地 URL 和客户端 map 环境变量；`pairing.command` 仍保留在快照里供 API/文档使用，但不在 UI 渲染；
- “更换地址”是两步确认，并明确提示：旧地址立即失效，但已签发的 DSH 浏览器 cookie 不会因此撤销；`ephemeral` 模式禁用此按钮；
- 安装卡片显示系统检测结果、平台安装方式、下载进度、错误和手动安装链接。

## 老 WebView 兼容

DSH 的 Web 客户端按现代 JS 引擎构建，直接调用 `AbortSignal.any`、`Promise.withResolvers`、`URL.canParse`、`Array.prototype.toSorted` 而不兜底（PDF 预览的 pdf.js 块还要 `Promise.try` 和 `URL.parse`）。HarmonyOS 与旧 Android WebView 没有这些 API，页面只会半坏：连接一直停在 “Reconnecting”，设置里的 Models 是空白，带链接或图片的消息会让 shell 的渲染器抛错，而只用一次性请求的 tab 和面板看起来正常。

远程访问本身就是这个页面到达手机的那条路，所以 `client.js` 在注册工厂之前先把这六个 API 补上：

- 只在缺失时定义，已有的原生实现原样保留；ES5 语法、单个补丁失败只记录不抛。清单不是版本表：每一条都在已发布的客户端 bundle 里有调用点，DSH 用到新 API 时同时加清单并递增 `REVISION`。
- `dsh.client.immediately` 把它放进 stage-one prefetch，脚本在其它插件 apply 之前执行。即使执行晚了也不致命：连接会退避重试，下一个 generation 就会连上。
- 结果写在 `window.__cuplivoHarnessCompat`：`revision`（页面已执行过旧副本时，新 revision 会重新跑一遍安装）、`installed` / `present` / `failed` / `missing` / `userAgent`。`missing` 只回答“这份清单还缺谁”，不代表 DSH 用到的 API 一定齐了。

## 失败模式

| 现象 | 原因 | 插件行为 |
| --- | --- | --- |
| `tailcat-not-found` | PATH/配置里没有 tailcat | 状态 `error`，面板显示安装卡片；door 仍可用 |
| `tailcat-platform-unsupported` | 当前 OS/架构没有自动安装目标 | 面板显示手动安装链接；不影响手动 `binaryPath` |
| `tailcat-brew-missing` | macOS 没有 Homebrew | 提示安装 Homebrew 或手动配置 |
| `tailcat-checksum-missing` / `tailcat-checksum-mismatch` | 官方校验清单缺项或下载被篡改 | 拒绝安装，保留旧版本 |
| `tailcat-download-failed` / `tailcat-extract-unavailable` | 网络失败、没有 tar/解压能力 | 安装失败，页面给出底层错误 |
| `door-socket-missing` | door 未起或 socket 被删 | supervisor 拒绝启动，提示先恢复 door |
| `door-tls-unsupported` | Web listener 是 HTTPS | door 拒绝启动，要求在前面终止 TLS 或改用 HTTP 本地监听 |
| `EADDRINUSE`/socket 被占用 | 另一个 DSH 实例或残留进程 | door 报错；不会杀掉不认识的进程 |
| 地址一直不出现 | DERP 不可达、代理阻断 | 状态停在 `starting`；保留 stderr 尾部供诊断 |
| `[peer] refused … not-in-allow` | 客户端不在白名单 | 面板计数并显示拒绝记录 |
| 地址更换后页面断开 | 页面本身正走旧隧道 | 属预期；在本机页面操作，或重新配对 |
| 页面半坏（Reconnecting、Models 空白、带链接的消息抛错） | WebView 引擎缺少 DSH 客户端需要的 API | 启动时由客户端补丁补齐；仍异常时读 `window.__cuplivoHarnessCompat`，`missing` 只说明清单内的缺口 |

## 测试

本包的 `node --test` 只覆盖 Host 侧：door 的 HTTP 解析与 cookie 铸造、控制路由、快照映射、路径放置、配置默认值与 manifest，以及客户端 bundle 在删掉原生 API 的上下文里的加载。tailcat 地址/日志解析、argv 构造、QR 矩阵、白名单持久化、安装器的平台矩阵与校验清单，连同它们的单测，都在 `tailcat-webui` 里；两边跑的是同一份实现。

真实下载、解压、运行 tailcat、serve 目标继续由 `tailcat-webui` 仓库的 `.github/workflows/installer-smoke.yml` 在 Linux、Windows、macOS runner 上执行，使用真实 GitHub release 并在测试后清理临时目录。本包 CI 在三种 OS 上只做 `npm ci`、语法检查、单元测试和 `npm pack --dry-run`，不再重复占用外部网络。

桌面版由 `.github/workflows/desktop-profile.yml` 覆盖。公开 CLI 拒绝 `--profile desktop`，runner 上也没有 Electron，所以工作流直接调用桌面宿主使用的公开入口 `@deepseek-ai/dsh/profile-boot` 的 `runProfile`，参数与 Electron 完全一致（回环地址、`--port 0`、`--no-open`）。profile 用公开命令准备：先用 `--from-default-profile web` 写出与桌面应用相同的两个 bundle，再用 `dsh plugin add` 安装本包，最后把目录改名成 `desktop`。断言全部走网络侧：面板 API 报出 `surface.profile === "desktop"`、`web.port` 等于实际监听端口、`door.target` 指向该端口；door 对 `Host: 127.0.0.1:18080` 铸造 cookie、对陌生 Host 拒绝且不发 cookie；带 cookie 取回的 index 里 `__DSH_BOOT__` 含有本插件条目，该条目的客户端 bundle 可以经 door 取到。Windows 与 macOS 跑关闭隧道的确定性路径，ubuntu 额外挂上 CI 的 tailcat stub、强制 `listen: tcp` 并用 Chromium 从 door（而不是 token URL）打开面板，断言桌面版徽标、托盘说明、遮罩地址与二维码按钮，并产出 `docs/screenshots/15-desktop-remote.png`。

没有构建步骤：包直接发布源码，客户端文件是原生 `React.createElement`，不需要打包。
