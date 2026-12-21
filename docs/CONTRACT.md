# Host ↔ 面板契约

面板只依赖一个 JSON 路由。它是 owner-only 的 DSH Fetch 路由；非 owner 在到达这里之前就被 DSH 的 Connection 层拒绝，所以插件不重复做身份判断。远程浏览器通过门卫能力 provider 获得共享的 owner Peer，同样满足这一要求；DSH 自己的本机 Token 登录照常有效。

- 路径：`/api/tailcat-remote`（精确匹配）
- 方法：`GET`、`POST`
- 请求体：`POST` 为 JSON，最大 64 KiB
- 响应：`application/json; charset=utf-8`，`cache-control: no-store`
- 失败：HTTP 4xx/5xx + `{ "ok": false, "error": { "code", "message" } }`

## GET

读取一份完整快照，不改状态。

```json
{
  "ok": true,
  "plugin": { "name": "@ds-hu/dsh-tailcat-remote", "version": "0.7.0" },
  "surface": { "profile": "web" },
  "now": "2026-11-24T16:22:50.998Z",
  "web": { "protocol": "http:", "port": 3080 },
  "config": {
    "binaryPath": "tailcat",
    "port": 13080,
    "listen": "socket",
    "keyName": "dsh-tailcat",
    "addressMode": "stable",
    "autoStart": true,
    "logAccess": true,
    "restartEnabled": true,
    "maxRestartAttempts": 10,
    "restartBaseDelayMs": 500,
    "restartMaxDelayMs": 30000,
    "customDerpMap": false
  },
  "settings": {
    "addressMode": "stable",
    "keyName": "dsh-tailcat",
    "regionMode": "auto",
    "regionValue": "",
    "psk": true,
    "hybrid": false,
    "fullAddress": false,
    "verbose": false,
    "logAccess": true,
    "autoStart": true,
    "restartEnabled": true,
    "maxRestartAttempts": 10,
    "restartBaseDelayMs": 500,
    "restartMaxDelayMs": 30000,
    "extraTargets": [],
    "sources": {
      "addressMode": "config",
      "keyName": "config",
      "regionMode": "config",
      "regionValue": "config",
      "psk": "config",
      "hybrid": "config",
      "fullAddress": "config",
      "verbose": "config",
      "logAccess": "config",
      "autoStart": "config",
      "restartEnabled": "config",
      "maxRestartAttempts": "config",
      "restartBaseDelayMs": "config",
      "restartMaxDelayMs": "config",
      "extraTargets": "config"
    }
  },
  "relay": {
    "mapUrl": "",
    "custom": false,
    "source": "default",
    "insecure": false,
    "fullAddress": false,
    "needsClientMap": false,
    "clientEnv": ""
  },
  "door": {
    "phase": "listening",
    "listening": true,
    "mode": "socket",
    "socketPath": "/home/you/.dsh/tailcat-remote.sock",
    "port": null,
    "target": { "host": "127.0.0.1", "port": 3080 },
    "lastError": null
  },
  "tailcat": {
    "phase": "online",
    "desired": true,
    "address": "tc…",
    "keyMode": "saved",
    "keyName": "dsh-tailcat",
    "addressMode": "stable",
    "port": 13080,
    "listen": "socket",
    "endpoint": { "mode": "socket", "socketPath": "/home/you/.dsh/tailcat-remote.sock" },
    "region": { "id": 304, "name": "Tokyo" },
    "binary": { "requested": "tailcat", "resolved": "/usr/local/bin/tailcat", "source": "path", "version": "v0.8.0", "error": null },
    "restarts": 0,
    "lastError": null,
    "lastExit": null,
    "warnings": [],
    "stderrTail": ["# Selected bootstrap relay region 304, Tokyo"],
    "recent": [
      {
        "kind": "connection",
        "peer": "nodekey:12815ee7…0d48",
        "protocol": "tcp",
        "port": 13080,
        "service": "forward",
        "via": "direct:192.168.1.3:51352",
        "durationMs": 8104,
        "at": "2026-11-24T16:27:43.000Z"
      }
    ],
    "refusals": 0,
    "startedAt": "2026-11-24T16:22:00.000Z",
    "onlineAt": "2026-11-24T16:22:02.000Z",
    "nextRestartAt": null
  },
  "installer": {
    "supported": true,
    "method": "archive",
    "platform": "linux",
    "arch": "x64",
    "version": "0.8.0",
    "installed": false,
    "installedVersion": null,
    "installedAt": null,
    "source": null,
    "binaryPath": "/home/you/.dsh/tailcat-remote/bin/tailcat",
    "asset": "tailcat_0.8.0_linux_amd64.tar.gz",
    "command": null,
    "manualUrl": "https://github.com/tailscale/tailcat#install",
    "busy": false,
    "phase": "idle",
    "progress": null,
    "error": null,
    "system": {
      "status": "found",
      "path": "/usr/local/bin/tailcat",
      "version": "v0.8.0",
      "compatible": true,
      "checkedAt": "2026-11-24T16:22:01.000Z"
    }
  },
  "devices": {
    "allow": [],
    "enforced": false,
    "count": 0,
    "file": "/home/you/.dsh/tailcat-remote/devices.json",
    "updatedAt": null,
    "warnings": []
  },
  "preferences": {
    "sidebarEntry": true,
    "derpMapUrl": "",
    "settings": {},
    "file": "/home/you/.dsh/tailcat-remote/preferences.json",
    "updatedAt": null,
    "warnings": []
  },
  "pairing": {
    "address": "tc…",
    "port": 13080,
    "localPort": 18080,
    "command": "tailcat forward tc… 18080:13080",
    "qr": { "version": 8, "size": 49, "rows": ["111111100…"] }
  },
  "safety": { "allowListEnforced": false, "rotateRevokesBrowserSessions": false }
}
```

`pairing` 在地址尚未产生时为 `null`。`tailcat.address` 与 `pairing.address` 相同；后者附带命令与二维码矩阵。面板默认把地址遮罩为长串 `*`，点“显示地址”才展开；概览的配对票根渲染地址、二维码、手动转发命令、本机地址和客户端 map 环境变量（`needsClientMap` 为真时），复制按钮始终复制完整值。`stderrTail` 已脱敏并截断，仅用于诊断。

`safety.rotateRevokesBrowserSessions` 恒为 `false`：地址轮换不会注销已经取得门卫能力的远程浏览器。能力只在 Host/插件重载时更换；停止隧道会切断访问路径，但能力值本身不变。DSH 的设备/会话管理对远程浏览器无效。

`tailcat.recent[].via` 是这条连接的路径（`derp:<region>` 或 `direct:<addr>:<port>`）。在 tailcat 0.8.0 下它只能来自 `[conn] open` 行——close 行既不带 `via`，也不带连接 id。因此配对只能按每个 `(peer, protocol, port)` 上开启与关闭的先后顺序进行，这假设同一键上的 close 与 open 同序到达（`tailcat-webui` 核心 supervisor 的入队与出队两端都按这个假设写）；同一个键视为一条队列，超过内部上限时保留**最老**的开启记录、丢弃最新的那条——宁可让新的一条读不出路径，也不把它的路径借给前一条。关闭时配不上 open，该字段为 `null`，面板显示 `—`：可能因为连接在插件启动或 tailcat 重启之前就已开着，也可能同一键的并发连接超过了单键上限或全局上限。tailcat 自己不知道某个字段时会打 `peer=unknown` / `via=unknown`（`cmd/tailcat/connlog.go`：`peer` 来自 `logOpenClose` 的初值，`via` 来自 `path()`），插件把这两个哨兵一并上报为 `null`（`peer` 因此也可为 `null`），由面板显示自己的占位符。若上游将来在 close 行也带上 `via`，该值优先于配对得到的值。`via` 为 `null` 表示“不知道”，不表示“没走中继”。

`tailcat.phase` 的取值：`stopped`、`starting`、`online`、`stopping`、`restarting`、`error`。

`tailcat.binary.source` 的取值：`managed`（受管安装）、`path`（PATH 或常见安装位置）、`config`（显式 `binaryPath`）。

`settings` 是面板与 profile 配置合并后的 tailcat 运行设置。`sources[key]` 为 `"panel"` 表示面板保存了该字段的覆盖，`"config"` 表示仍跟随部署配置；面板只在字段旁标记 `面板覆盖`，未标记的字段继续跟随配置，避免把策略值误当成默认值。`extraTargets` 是规范化的 `virtual:target` 列表。

`relay` 是面板看到的有效中继来源：`mapUrl` 为空表示 tailcat 官方 map；非空时 `source` 为 `"panel"`（面板偏好）或 `"config"`（profile 配置兜底），`custom` 等价于 `mapUrl !== ""`。`insecure` 在 URL 为 `http://` 时为 `true`；`clientEnv` 是给客户端的 `TAILCAT_DERPMAP_URL` 赋值。`fullAddress` 为 `true` 时 tailcat 打印内嵌 DERP 节点的完整地址，`needsClientMap` 为 `false`，`clientEnv` 为空——客户端不需要 map。`config` 视图只保留 `customDerpMap` 布尔值，不把部署配置的 URL 混进面板运行状态。

`preferences` 是面板自己拥有的偏好，与部署配置分开：`sidebarEntry` 表示侧栏是否保留一行快捷入口（默认 `true`）；`derpMapUrl` 是可选的面板中继 map 覆盖（默认 `""`）；`settings` 只保存面板显式改过的 tailcat 字段（默认 `{}`），未出现的键继续跟随 profile 配置。`sidebarEntry` 由客户端在 apply 时读一次，决定是否注册 `sidebar.panellist`；`main` 页面与设置 section 始终注册。`derpMapUrl` 为空时回退到 profile 的 `derpMapUrl`，再回退到 tailcat 官方 map。保存 map 不会重建 tailcat 密钥，因此稳定密钥的短地址不变；运行中的隧道会重启读取新 map，若 30 秒内没有上线，面板恢复上一个偏好并返回错误。文件缺失、损坏、URL 非法或字段类型不对时按默认值处理并带 `warnings`，不会因为一次读失败而让入口消失。偏好文件版本为 `2`；旧文件没有 `settings` 时按空覆盖读取。

### `surface`

Host 启动这个插件时所在的 profile，只在面板里用于显示运行环境，不参与任何安全判断。

- `surface.profile`：`profileContext.name`，如 `"web"`、`"desktop"`；Host 不是由 profile 启动器拉起时为 `null`（单测、手搭的 Cordis 树）。
- 旧 Host 没有这个字段，新面板按“未知”降级；旧面板忽略它。字段只影响文案和诊断行，不影响 door、tailcat 或白名单。
- 面板对 `"desktop"` 额外显示桌面版徽标和托盘说明；值本身不会被当作权限或能力开关。

`installer` 是安装器的只读状态：

- `system.status`：`checking`、`found`、`missing`。`found` 表示用户已经装了 tailcat，插件会直接使用；
- `system.compatible`：`true`/`false`/`null`。`false` 表示检测到的版本低于 0.8.0（缺少 Unix-socket serve / `--log` 等本插件依赖的能力），面板会改为提供受管安装；
- `supported` / `method`：当前平台是否能自动安装，`archive` 或 `brew`；
- `phase`：`idle`、`starting`、`checksums`、`downloading`、`verifying`、`extracting`、`installing`、`homebrew`、`done`、`error`；
- `progress`：下载时的 `{ phase, received, total, percent }`，其余阶段为 `null`；
- `installed` 表示受管目录里已有可执行文件，不代表系统检测结果。

## POST

请求体必须包含 `action`。动作串行执行；`start` 会先确保 door 可用。

| action | 额外字段 | 行为 | 成功后的额外状态 |
| --- | --- | --- | --- |
| `start` | — | 启动 tailcat；已停止时重建进程 | `tailcat.desired: true` |
| `stop` | — | 停止 tailcat，保留 door | `tailcat.phase: "stopped"`，地址清空 |
| `restart` | — | 停掉再用当前配置启动；地址通常不变 | 新进程、`restarts` 递增 |
| `rotate` | `region?: { regionMode, regionValue }` | 可先保存下次换地址的区域；覆盖保存密钥、重启、等新地址上线。`ephemeral` 模式不支持轮换区域 | `tailcat.address` 改变，旧地址失效；`settings.regionMode` / `regionValue` 若提交则更新 |
| `devices` | `allow: string[]` | 规范化并持久化白名单；运行中的 tailcat 会重启以应用 | `devices.enforced` / `count` 更新 |
| `sidebar` | `sidebarEntry: boolean` | 持久化侧栏入口开关。不重启任何进程；页面在下次加载时按新值注册快捷行 | `preferences.sidebarEntry` 更新 |
| `derpMap` | `derpMapUrl: string` | 持久化可选 DERP map URL；空串清除面板覆盖。不重建密钥；运行中的隧道会重启读取新 map，失败时恢复上一个偏好 | `relay.*` 与 `preferences.derpMapUrl` 更新 |
| `settings` | `settings: { … }` | 合并并持久化 tailcat 设置覆盖；`null` 删除某个覆盖。需要重启的字段会让运行中的隧道重启并等待上线，失败时恢复上一个覆盖并返回错误 | `settings.*` / `preferences.settings` 更新，必要时 `tailcat` 重启 |
| `install` | `force?: boolean` | 安装受管 tailcat。默认会跳过已有受管副本；`force` 强制重新安装。隧道若在运行会短暂停止，成功后按原状态恢复 | `installer.*` 与 `tailcat.binary.source` 更新 |

示例：

```json
{ "action": "devices", "allow": ["nodekey:…64 hex…"] }
{ "action": "install", "force": true }
{ "action": "sidebar", "sidebarEntry": false }
{ "action": "derpMap", "derpMapUrl": "https://relay.example.com/derpmap.json" }
{ "action": "settings", "settings": { "fullAddress": true, "psk": true } }
{ "action": "settings", "settings": { "addressMode": null } }
{ "action": "rotate", "region": { "regionMode": "explicit", "regionValue": "304" } }
```

`allow: []` 表示仅凭地址访问；非空数组会变成 `tailcat serve --allow=…`。

成功响应是 `{ "ok": true, ...snapshot }`，与 GET 同形，面板直接用它替换本地状态。

### 错误码

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | `invalid-json` | 请求体不是 JSON |
| 400 | `unknown-action` | 未知 action |
| 400 | `invalid-device-key` / `invalid-device-list` | 公钥格式不对或 `allow` 不是数组 |
| 400 | `invalid-derp-map-url` | map URL 不是绝对 HTTP(S) URL、带凭据/片段或超过长度上限 |
| 400 | `invalid-preference` | 偏好字段类型不对 |
| 400 | `invalid-settings` | 设置字段类型/范围不对，或组合不可能（hybrid 必须有 PSK、非 auto 区域必须给值、额外端口冲突） |
| 409 | `door-in-use` / `door-path-occupied` | door socket 被另一个活进程占用，或路径不是 socket |
| 409 | `door-tls-unsupported` | Web listener 是 HTTPS |
| 413 | `body-too-large` | 请求体超过 64 KiB |
| 500 | `internal` | 未预期错误 |
| 400 | `tailcat-platform-unsupported` | 当前 OS/架构没有自动安装目标 |
| 409 | `tailcat-binary-overridden` | `binaryPath` 是显式路径，受管安装不会生效 |
| 502 | `tailcat-download-failed` / `tailcat-checksum-*` / `tailcat-archive-invalid` | 下载、校验或解压失败 |
| 502 | `derp-map-start-failed` / `derp-map-apply-failed` | 新 map 下 tailcat 未上线或启动失败；偏好已回滚到上一个 map |
| 502 | `settings-start-failed` / `settings-apply-failed` | 新设置下 tailcat 未上线或启动失败；设置覆盖已回滚到上一组值 |
| 503 | `tailcat-not-found` / `tailcat-spawn-failed` | tailcat 找不到或无法启动 |
| 503 | `tailcat-brew-missing` / `tailcat-extract-unavailable` | macOS 没有 Homebrew，或系统没有解压能力 |
| 503 | `tailcat-version-too-old` | 检测到/安装到的 tailcat 低于 0.8.0，缺少本插件依赖的能力 |
| 503 | `door-listen-failed` / `door-socket-missing` | door 未监听或 socket 丢失 |
| 503 | `disposed` | 插件正在卸载 |

`tailcat-not-found` 的 message 会包含 `binaryPath` 与底层解析错误；面板用 `tailcat.binary.resolved === null && tailcat.phase === "error"` 识别安装提示。面板只在 `installer.supported` 为真、没有显式 `binaryPath` 覆盖、且（没有检测到系统 tailcat 或检测到的版本低于 0.8.0）时显示安装按钮；检测到可用的系统 tailcat 时不会再诱导用户下载。

## 兼容性

这是插件内部契约，不承诺跨大版本稳定。客户端与 Host 在同一个包里发布，版本一致；升级时一起升级。白名单文件格式是持久化契约（`version: 1`），偏好文件版本为 `2`，两者都需要向后兼容。
