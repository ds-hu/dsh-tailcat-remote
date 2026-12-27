# 安全说明

远程访问把一个本来只对本机开放的 Web GUI 交给 tailcat 隧道。它不改变 DSH 自己的登录模型，但确实扩大了可达范围，并增加了一个门卫能力层。这份文档说明信任边界、已知限制和推荐配置。

## 信任边界

```
不可信网络
   │  只知道 tailcat 地址，或地址 + 未授权设备密钥
   ▼
tailcat DERP / 直连（加密）
   │
   ▼
tailcat serve（本机进程）
   │  13080 → Unix socket 0600（Windows 默认回环 TCP）
   ▼
Door ──► DSH Connection（Host/Origin、admit、门卫能力 provider、其他 provider）
   │
   ▼
DSH Web / API / WebSocket
```

- **Door 不是公网监听。** 默认只创建 `$DSH_HOME/tailcat-remote.sock`（0600），本机其他用户不能连接；同用户的本地进程可以连接，这是本机进程信任模型的自然结果。
- **tailcat 是唯一的隧道入口。** Linux/macOS 上插件不打开 TCP 端口；Windows 上 tailcat 不支持 Unix socket 目标，door 绑定 `127.0.0.1` 的 TCP 端口，仍不对局域网开放。只有 `tailcat serve` 能把虚拟端口 13080 映射到 door。
- **门卫能力和 provider 由插件管理。** Door 不做账号体系；bootstrap 时调用 `connection.admit()`，由 DSH 依次询问已注册的认证 provider。本插件的 provider 只接受一个 per-Host 的随机能力 cookie，成功后返回共享的 owner Peer。DSH 自己的认证 provider（例如本机 Token 登录）照常工作。
- **地址是一份凭据。** tailcat 地址本身足以建立隧道；没有设备白名单时，拿到地址的浏览器首次访问 `GET /` 就会自动得到门卫能力 cookie，从而以 owner 身份进入。使用同一远程 authority 的所有浏览器共享这一能力和同一个 owner Peer；它们不是 DSH 的登录/设备会话，DSH 的设备/登录管理无法列出或注销它们。地址应当按密码对待。

## 首次访问如何获得门卫能力

远程浏览器第一次打开 `http://127.0.0.1:18080/` 时没有门卫 cookie，也不会看到登录页。Door 只在无 token 的 `GET /` 上调用 `connection.admit()`；收到 `{ rejection: 401 }` 时，它写入本插件的能力 cookie 并回 303 到 `./`：

- **能力秘密：** Host 启动时生成一份 32 字节随机值（base64url），只保存在进程内存里，不写盘、不进日志或快照；Host/插件重载即换新。
- **cookie 名：** `dsh-tailcat-` 加规范化 `Host` authority（含端口）的 SHA-256 base64url。cookie 按 host 作用域，所以同一台机器上不同端口的 DSH 实例不会互相覆盖，也不会接受为其他 authority 签发的 cookie。
- **属性：** `HttpOnly; Path=/; SameSite=Lax`。Door 只允许明文 HTTP 的 Web listener，因此不加 `Secure`。
- **校验：** provider 要求该 cookie 恰好出现一次，并用常量时间比较验证；成功后返回同一个 owner Peer。

bootstrap 之外（资源、API、WebSocket 升级），door 不解析请求体，原样转发。**这不是 DSH 的浏览器登录或设备会话**：DSH 的设备/登录管理不会列出这些远程浏览器，也无法按 DSH 会话注销它们；本插件也不提供按浏览器退出。DSH 自己的本机 Token 登录仍然存在，并走它自己的 provider。所有使用相同远程 authority 的浏览器共享同一个能力和 owner Peer。

副作用是：**能在 tailcat 上到达 door 的客户端，会自动获得门卫能力**。这正是“有地址就能访问、不用在远程地址输入 token”的设计目标，也意味着地址泄露等于访问权泄露。设备白名单是限制这一点的机制。

## 设备白名单

默认关闭，面板会显示红色警告。添加至少一个客户端公钥后，tailcat 以 `--allow=…` 启动，不在列表中的客户端在握手阶段被拒绝，door 根本收不到请求。

在客户端生成身份：

```sh
tailcat genkey --client --key=client-default
```

命令会打印一行 `nodekey:…` 公钥；把它粘进面板的“允许的客户端公钥”，保存并应用。私钥留在客户端，不要发到 Host。

白名单保存在 `$DSH_HOME/tailcat-remote/devices.json`，0600，原子替换。损坏时插件回退到“仅地址”模式并在面板给出警告；这是一次可用性优先的降级，发现警告后应立即修复。

## 地址轮换

“更换地址”会覆盖保存的 tailcat 服务器密钥、重启隧道，使旧地址立即失效。它**不会**轮换门卫能力：能力值和认证 provider 属于当前 Host 进程，只有 Host/插件重载或停用插件才会生成新的随机值，旧 cookie 也才随之失效。停止隧道会切断访问路径，但不会更换能力；重新启动隧道后，持有原 cookie 的浏览器仍会通过。DSH 的设备/登录管理看不到这些浏览器，也无法按 DSH 会话注销它们；本插件也不提供按浏览器退出。

旧地址失效后，只使用旧地址的浏览器无法再连接；但能力值本身没有变化，一旦同一 Host 有新的可达地址，旧的 cookie 仍会被接受，直到 Host/插件重载。这正是地址轮换不能代替能力撤销的原因。

如果地址已经泄露，正确顺序是：

1. 在面板更换地址，使旧地址立即失效；
2. 检查并收紧客户端公钥白名单，移除不再信任的设备；
3. 如果必须让已经拿到能力 cookie 的浏览器立即失效，重载 Host/插件（或停用插件）；只停止隧道会切断访问路径，但能力值不变。DSH 的设备/会话管理对此无效。

只做第 1 步不会更换能力；旧浏览器持有的能力仍然有效直到 Host/插件重载。单个能力值不能被单独作废，真正的撤销在 tailnet 层：客户端公钥、白名单和隧道本身。

## 可配置的 tailcat 服务器行为

面板的“隧道与身份”“中继”“地址与区域”“访问与凭据”“自动化与界面”五个抽屉会改变 tailcat 的真实启动参数。默认值与旧版本一致；改动需要理解各自的信任影响：

- **密钥名与地址模式。** `stable` 保存密钥并复用地址；`ephemeral` 每次启动生成新地址。两者都通过 tailcat 的 `genkey`/`serve --key` 实现；面板不会把私钥发到客户端。
- **PSK 关闭（`psk: false`）。** 地址会去掉 WireGuard 预共享密钥，缩短但削弱一层凭据；只应为了兼容旧客户端而临时使用。`hybrid` 是实验性混合后量子握手，必须与 PSK 同时开启；客户端不支持时会连不上。
- **完整地址（`fullAddress: true`）。** 地址内嵌当前 DERP 节点，客户端不再需要 map；代价是地址更长，且把当前中继拓扑放进二维码/剪贴板。它不会让地址更难泄露，只是减少客户端配置。
- **区域选择（`regionMode` / `regionValue`）。** `explicit` / `hosts` 决定下次生成或轮换密钥时固定到哪个 DERP，属于中继信任选择；只写进密钥，不会立即改地址。真正应用区域仍需要显式“更换地址并应用区域”。
- **额外端口（`extraTargets`）。** 每一条 `virtual:target` 都让 tailcat 把另一个本机端点暴露给同一批已授权客户端。只映射确实需要远程访问的 loopback 服务；不要映射到局域网地址、管理接口或带默认口令的服务。面板拒绝 door 端口、重复虚拟端口，以及回环指向 DSH Web 监听端口的映射（那会绕过 door），但无法判断目标服务本身是否安全。
- **详细日志（`verbose`）。** 会把更多 tailcat 诊断写入 stderr 尾部，可能包含中继主机名和连接细节；诊断区仍做地址/nodekey 脱敏，但贴日志前应自行检查。
- **重启策略（`restartEnabled` / 退避参数）。** 只影响进程生命周期，不改变鉴权；过小的退避会在上游持续失败时制造重试噪音。

这些覆盖保存在 `preferences.json` 的 `settings` 中，文件 0600，通过 owner-only 控制路由写入；它不会改动 profile 部署配置，也不会写入 tailcat 密钥目录之外的位置。

## 受管安装的信任边界

“一键安装”不是静默更新，也不是把第三方二进制塞进 npm 包。它的信任链如下：

- **只在用户点击时联网。** 插件没有 postinstall 脚本，不会在后台下载；安装动作必须在面板点击，或在已认证的 owner API 上显式调用 `install`。
- **Linux / Windows：** 从 `https://github.com/tailscale/tailcat/releases/tag/v0.8.0` 下载与当前 `process.platform`/`process.arch` 对应的官方资产，并从同一个 release 读取 `checksums.txt`。下载完成后先校验 SHA-256，校验不通过就删除临时文件并保留旧版本。HTTPS 保护传输，校验值保护下载完整性；如果上游 release 本身被攻破，校验值也会一起被改，插件无法提供超过上游的保证。
- **macOS：** 先执行 `brew update`，再通过 Homebrew 安装/升级 `tailcat` formula；信任 Homebrew 的 formula、bottle 或源码构建链。没有 Homebrew 时不会尝试其他来源，而是提示手动安装。
- **用户已有的 tailcat：** 检测和正常启动只读取、探测 `PATH`、Homebrew 前缀等常见位置，不移动、不覆盖、不升级。检测到 0.8.0 或更新的系统版本时，面板不再显示下载按钮；更旧的版本会被标为不兼容。只有用户点击安装后，macOS 才会通过 Homebrew 升级过旧的系统 formula（因为 macOS 没有官方静态二进制），Linux/Windows 则新建受管副本、不动系统安装。
- **写入位置：** 受管可执行文件固定在 `$DSH_HOME/tailcat-remote/bin/tailcat`（Windows 为 `tailcat.exe`），模式 0755；临时下载目录权限 0700；元数据 `tailcat.json` 权限 0600；替换采用同目录备份 + 原子 rename。系统 `PATH` 不会被修改，也不会向系统目录写入任何文件。
- **执行权限：** 受管 tailcat 与 Host 使用同一个 OS 用户运行，因此拥有该用户的权限。不要把 `binaryPath` 指向可被其他用户写入的路径。

受管安装的 tailcat 遵循上游 BSD-3-Clause 许可，归属见 [NOTICE](../NOTICE)。

## 桌面版（desktop profile）

桌面应用没有新增信任边界，但改变了默认的进程生命周期：

- **Host 的暴露面不变。** 桌面 Host 只监听 `127.0.0.1` 上由系统分配的随机端口；door 仍是 Unix socket（Linux/macOS）或仅绑定 `127.0.0.1` 的 TCP（Windows）。随机端口不会暴露给 tailcat 或局域网，它只在 Host 内部被 door 读取。
- **默认长期在线。** 桌面应用通常常驻系统托盘，关闭窗口不结束 Host，隧道因此默认一直可用。要撤销这条访问路径，从托盘退出应用，或在面板停止隧道。
- **远程浏览器不是 DSH 会话。** 远程浏览器经 door 拿到的是本插件的门卫能力 cookie，绑定到远程实际使用的 authority（`127.0.0.1:18080`）；它不是 DSH 的普通浏览器会话 cookie。桌面窗口和远程浏览器共享同一个 Host 和同一个 agent 会话；所有远程浏览器再共享同一个门卫能力和 owner Peer。DSH 的设备/登录管理不会列出这些浏览器，也无法单独注销它们——这不是多用户隔离，只把地址给信任的人。
- **桌面宿主额外安装的认证组件。** 目标桌面 profile 在 Web bundle 之外还包含私有的 `@deepseek-ai/dsh-desktop-host`，并在 `runProfile` 之后安装 `DesktopAuthentication`。本插件的 provider 通过公开的 `connection:authentication` 注入注册（属性访问 `ctx.connection.authentication`），不依赖也不修改这些私有组件；桌面 CI 用 web 派生 profile 近似，无法复现它们。
- **桌面独有能力不会被远程放大。** Browser 侧边栏标签、原生文件对话框、平台账号登录等能力只在 Electron 窗口内存在；远程浏览器只能看到普通 Web 界面。
- **升级会短暂断开。** 桌面应用升级会重启 Host，隧道随之重建；保存的 tailcat 密钥和地址不变，但重连前远程页面不可用。

## 已知限制

- **远程浏览器共享一个门卫能力。** 同一 Host 与远程 authority 的所有远程浏览器共享一个能力值和一个 owner Peer；DSH 的设备/登录管理不列出它们，本插件也不提供逐浏览器退出。撤销只能通过 tailnet 层（移除客户端公钥、收紧白名单）、Host/插件重载或停止隧道。
- **Door 只支持明文 HTTP 的 Web listener。** 如果 DSH 配置了 TLS，插件拒绝启动 door（`door-tls-unsupported`）。原因是 door 本身是 tailcat 隧道后面的明文 HTTP 远程端点，不终止 TLS：它不会把 HTTPS listener 的证书/协议透传给远程浏览器，也不在隧道里提供 TLS 终止。要在 TLS 场景使用，应让 tailcat 映射到一个明确终止 TLS 的反向代理并单独评估；当前版本不提供这个模式。
- **`listen: tcp` 会扩大本机可达面。** 绑定 `127.0.0.1` 后，本机任何进程都能访问 door；Unix socket 0600 是 Linux/macOS 的默认值。Windows 因 tailcat 不支持 Unix socket 目标而默认 tcp；不要把该端口转发到局域网。
- **tailcat 自身的信任假设。** 插件信任 tailcat 二进制、它的 DERP map、本机代理配置和本机用户环境。请从可信来源安装 tailcat，并保持更新；Unix-socket door 和 `--log` 需要 tailcat 0.8.0 或更新。
- **自定义 DERP map 是一个信任锚。** 面板可选的 map URL 决定 Host 和客户端使用哪些中继。恶意 map 可以把中继指向攻击者；WireGuard 仍加密内容，但连接时间、流量大小和端点等元数据会暴露。只使用自己控制或明确信任的 map。
- **HTTP map 可被中间人替换。** 生产环境用 HTTPS。插件只校验 URL 形状（绝对 HTTP(S)、无内嵌凭据/片段、长度上限），不下载、不校验 map 内容；map 的 `HostName` 仍由 tailcat 解析和连接。
- **map URL 会出现在面板、客户端环境变量和 tailcat 命令行里。** 不要把长期凭据放进 URL；tailcat 的错误输出可能带出 URL，诊断区会显示 stderr 尾部。
- **自定义 map 不改变短地址，但必须包含当前 region。** 漏掉当前密钥的 region 时 tailcat 无法建立隧道，插件回滚到上一个 map。客户端必须使用同一份 map；二维码只编码地址，不编码 map。
- **访问日志是诊断数据。** `--log` 会记录 peer 公钥前缀/后缀、端口、路径和时长；插件对地址和完整 nodekey 做脱敏，但日志仍可能透露连接时间与设备数量。关闭 `logAccess` 可减少记录；`verbose` 会增加日志量。
- **额外端口会扩大暴露面。** `extraTargets` 让 tailcat serve 把更多本机端点映射进隧道；每个目标都应按“可被所有已授权客户端访问”来评估。不要映射管理端口、数据库、局域网地址或没有独立认证的服务。
- **地址格式与 `psk` 是安全取舍。** 关闭 PSK 或启用 `hybrid` 会改变地址和握手；`fullAddress` 把中继节点写进地址。它们都在面板中明确标注“会变地址”，不会静默发生。
- **二维码等同地址。** 二维码只编码 tailcat 地址；截图、投屏或转发二维码与转发地址等价。面板默认遮罩地址，但这只是防肩窥展示，不是加密：复制、二维码和 DevTools 仍能得到真实值。
- **本插件没有经过独立安全审计。** 它通过 DSH Connection 的公开认证扩展点工作，但没有经过独立安全审计或形式化验证。

## 推荐配置

1. Linux/macOS 保持默认的 Unix socket door；Windows 使用默认的 `127.0.0.1` TCP door。不要直接暴露 3080，也不要把 door 端口转发到局域网。
2. 在分享地址前添加至少一个设备公钥；面板的红色警告消失后再继续。
3. 用 `stable` 地址模式；需要轮换时用面板按钮，不要手改密钥文件。使用自定义 DERP map 时，先确认 map 包含当前密钥的 region，再保存；不要用“更换地址”去试探 map。把 `regionMode` 固定到可信区域，而不是依赖自动选择。
4. 保持 `psk: true`，除非确实需要兼容不支持 PSK 的旧客户端；不要把 `hybrid` 当成已经过审计的加固。额外端口只映射必要的 loopback 服务。
5. 不要把地址、二维码或带 `nodekey:` 的日志贴到公开 issue；需要贴日志时先脱敏。
6. 优先使用面板的受管安装，或只从官方发行版/可信包管理器安装 tailcat；安装后在诊断区核对来源、版本和路径。
7. 在不再需要远程访问时，在面板停止隧道，或停用插件。桌面版可以直接从托盘退出应用：这会结束 Host 和隧道。

## 报告问题

发现安全问题请通过 GitHub Security Advisory 私下报告：

<https://github.com/ds-hu/dsh-tailcat-remote/security/advisories/new>

不要在公开 issue 中附带真实地址、私钥或门卫能力 cookie。
