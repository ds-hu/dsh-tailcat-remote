# 设计意图与边界

这份文档回答一个问题：**这个插件到底该做什么、现在有没有做多。**

它不介绍怎么用（看 [README](../README.md)），也不展开实现细节（看 [TECHNICAL](TECHNICAL.md)）；它只记录范围判断，方便以后改代码前先对照一次。

## 一句话意图

> `tailcat-webui` + 内置 DSH 远控。

拆成两条硬约束：

1. **可视化管理本机的 tailcat**，并且只优雅调用 tailcat 自己对外暴露的能力；
2. **把 DSH 的 Web 端口追加给 tailcat**，让远程浏览器不用再走 DSH 登录流程，而由门卫能力直接进入。

除此之外的能力都不属于这个插件。

## 能力映射

| 面板里的东西 | 谁提供 | 插件做了什么 |
| --- | --- | --- |
| 启动 / 停止 / 重启隧道 | `tailcat serve` 进程 | 管理 argv 与生命周期，读退出码 |
| 地址、中继区域、连接记录 | `tailcat serve --log` 的标准输出 | 逐行解析，转成快照字段；不猜、不补 |
| 稳定密钥 / 换地址 | `tailcat genkey` 与 tailcat 自己的 key 文件 | 调用 `genkey`，失败时恢复上一把 key |
| 白名单 | tailcat `--allow=` | 保存 `devices.json`，拼进 argv，由 tailcat 执行拒绝 |
| 后量子握手 | tailcat `--hybrid` | 只切换开关；没有自研密码学 |
| 额外端口映射 | tailcat `serve` 的 `virtual:target` | 校验、去重，保留 door 端口 |
| 自定义中继 | tailcat 的 DERP map 环境变量 | 保存 URL，重启时交给 tailcat |
| DSH Web 端口 | DSH `ctx.webServer.port` | 每次请求现取，作为 door 的上游 |
| 首次访问自动进入 | DSH `Connection` 的 `admit` + `connection:authentication` provider（属性 `ctx.connection.authentication`） | 门卫签发 per-Host 能力 cookie；provider 验证后返回共享 owner Peer；不是 DSH 登录/设备会话 |
| 二维码 | 地址字符串 | 本地画二维码，纯展示，不联网、不上传 |
| 受管安装 | tailcat 官方 release 资产 / Homebrew | 只在用户点击后下载、校验、解压 |

## 已修正的偏离

- **文案不再把远程浏览器说成 DSH 浏览器会话。** README、SECURITY、TECHNICAL 和轮换提示都改成了现在的真实行为：门卫签发自己的 per-Host 能力 cookie，经 DSH 的认证 provider 返回共享 owner Peer；DSH 的设备/登录管理看不到也无法撤销这些浏览器。
- **README 还在教六页设置和手动 `tailcat forward`。** 已改成三间房 + Easy DSH 优先，手动路径留在票根里。
- **README 的功能描述还在说“客户端只需要一行命令”。** 已改成“Easy DSH 扫码，或地址加一行命令”。
- **设计规范里的二维码还画在存根里。** 已改成当前实现：高亮入口在手动转发命令之上，二维码在入口下方展开。

## 接受的偏离（有意保留）

这些是范围上“多出来”的部分。保留它们不是因为顺手，而是因为删掉会破坏两条硬约束里的某一条。

### 1. 受管安装器

下载 tailcat 官方二进制、用官方 `checksums.txt` 校验、解压进插件自己的目录；macOS 上可能调用 Homebrew。

- **为什么留：** 没有 tailcat 就没有这个插件。让用户先自己去装、再回来配 `binaryPath`，等于把入口门槛抬到插件之外。
- **边界：** 只在用户点击时联网；不写系统 `PATH`；不覆盖用户已有的安装；不把二进制塞进 npm 包。
- **风险：** 供应链依赖 tailcat release 与 Homebrew；诊断页显示来源、版本和校验结果，失败时给手动路径。

### 2. WebView 兼容 shim

`client.js` 开头有一层约 200 行的 ES5 shim，补 `AbortSignal.any`、`Promise.withResolvers`、`Promise.try`、`Array.prototype.toSorted`、`Array.prototype.toReversed`、`URL.canParse`、`URL.parse`。

- **为什么留：** 这个插件的使用场景就是把手机带进 DSH WebUI；HarmonyOS 和旧 Android WebView 缺这些 API 时，DSH 自己的连接和渲染会直接坏掉。插件 bundle 比任何插件都早注册，是唯一能补的时机。
- **边界：** 只补缺失的 API，不覆盖原生实现，不改变 DSH 行为，不碰 tailcat；每个 API 都能在 DSH 已发布 bundle 里找到调用点。
- **风险：** 它知道 DSH 前端用了哪些 API，DSH 升级后可能需要补新条目；这是“远控体验”的一部分，不是 tailcat 管理的一部分，严格按两条硬约束算越界。

### 3. 解析 tailcat 的 `--log` 文本

地址、中继区域和连接记录都来自 `tailcat serve --log` 的文本输出，而不是结构化 API。

- **为什么留：** tailcat 0.8.0 没有提供等价的查询接口；不开 `--log` 就拿不到实时地址和连接记录。
- **边界：** 只解析无法从进程状态或 argv 得到的字段；解析器各自有单测和样例；版本低于 0.8.0 直接拒绝启动；解析不到时保留上一份快照并在诊断里显示，而不是猜。
- **风险：** tailcat 若改日志格式，字段会缺失。这是当前唯一的耦合点，升级 tailcat 时必须先跑解析测试。

### 4. 通过门卫能力进入，而不是 DSH 登录

不是把 DSH 的鉴权关掉，而是**让远程浏览器不用走 DSH 登录页**：door 在无 token 的 `GET /` 上调用 `connection.admit()`；没有有效凭据时，门卫签发自己的 per-Host 能力 cookie。本插件注册的 `connection:authentication` provider 验证这个 cookie，成功后返回共享的 owner Peer；authority 绑定客户端看到的 `127.0.0.1:18080`。

- **为什么留：** 这正是“有地址就能访问、不用输入 token”的产品目标；DSH 0.4 没有公开的“替远端 authority 铸造 DSH Token cookie”的 API，`connection:authentication` + `admit` 是公开扩展点。
- **边界：** 远程浏览器不是低权限访客：能力验证成功后返回共享 owner Peer，在该 authority 下拥有 owner 权限；插件不提供多用户、不保存 per-browser 会话、不提供逐浏览器退出；DSH 自己的本机 Token 登录仍然存在。
- **风险：** 地址泄露等于访问权泄露。所有同一远程 authority 的浏览器共享一个能力和一个 owner Peer；DSH 设备/会话管理不列出也无法撤销它们。真正的撤销在 tailnet 层（移除客户端公钥、收紧白名单、停止隧道/停用插件）；轮换地址不会轮换能力，能力在 Host/插件重载时更换。

### 5. 设置 section、侧边栏入口与桌面版徽标

纯 DSH 呈现层：同一份快照有两个入口，桌面版多一行托盘说明。

- **为什么留：** DSH 的插件就该长在 DSH 的界面里；这层不改变任何 tailcat 行为。
- **边界：** 侧边栏入口可以关；设置里的入口始终保留；桌面版只是读 `profileContext`，不改 door 和 argv。

## 明确不做

- 不暴露 tailcat 的 `ssh`、`files`、`exec`、`exit-node`、`perf`、`all` 服务模式。
- 不开公网端口，不内置反向代理，不接管 DSH 的 TLS。
- 不做 DSH 账号体系、多租户或权限模型。
- 不解析或修改 DSH 的会话数据库；DSH 的登出/撤销对门卫能力不生效，本插件也不提供逐浏览器退出。真正的撤销在 tailnet 层。
- 不把 tailcat 日志上传到任何地方；最近连接只留在本机内存/快照里。

## 改代码前的检查

1. 这个功能能用 tailcat 现有 CLI/日志完成吗？能，才继续。
2. 它属于“管 tailcat”还是“把 DSH 端口接进 tailcat”？都不属于，就不该加。
3. 它是否让插件知道了 tailcat 的私有格式？如果是，补解析测试和失败降级。
4. 它是否改变了远程访问的鉴权语义？如果是，先改这份文档和安全说明，再改代码。
