<p align="center">
  <img src="docs/assets/character.jpg" width="560" alt="A cat-eared girl holding a pixel-cat plush, with a screen reading tailscale up behind her">
</p>

<p align="center"><sub>Character and icon artwork created with gpt-image-2.6.</sub></p>

<h1 align="center">Remote Access</h1>

<p align="center">
  <strong>Reach DeepSeek Harness from any network through tailcat — no public port, no inbound firewall change.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ds-hu/dsh-tailcat-remote"><img alt="npm" src="https://img.shields.io/npm/v/@ds-hu/dsh-tailcat-remote?color=0F766E"></a>
  <a href="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/desktop-profile.yml"><img alt="Desktop profile" src="https://github.com/ds-hu/dsh-tailcat-remote/actions/workflows/desktop-profile.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-0F766E"></a>
  <a href="README.md">中文</a>
</p>

---

## What it is

DeepSeek Harness listens on the local machine by default. Opening the same GUI from a laptop, phone, or another computer usually means a public port, port forwarding, or a reverse proxy.

Remote Access folds that into one plugin. The Host supervises a `tailcat` process and a tailnet-only local door. The client scans with Easy DSH, or takes a tailcat address and one command. The same package serves the **web profile** of `dsh web` and the **desktop profile** of the Electron application.

<p align="center">
  <img src="docs/screenshots/12-sidebar-page.png" alt="The three-room console opened from its sidebar row: Overview, Settings and Diagnostics, the tail line between this Harness and the client, the highlighted QR action and the masked pairing ticket" width="860">
</p>

<p align="center">
  <img src="docs/screenshots/15-keeper.png" alt="The keeper card: a round portrait, a rose bow, the pixel cat and the 'Cat on watch' note" width="720">
</p>

## What you get

- **One address across networks.** No public port. tailcat uses a DERP relay or a direct path, and the browser finally talks to the client's own `127.0.0.1`.
- **Scan or copy to pair.** The address is masked with a long `*` placeholder until you choose **Show address**; Copy always copies the full value. A highlighted row on the ticket opens the QR code, which the recommended Easy DSH client scans in one step.
- **Three rooms, one job each.** Overview answers "can a client get in, and how?"; Settings keeps the tailcat switches in five folded drawers that save on their own; Diagnostics keeps facts, the installer, history and the log tail out of the way. Each field says whether the profile config or the panel supplied it and whether it needs a restart or may change the address.
- **Extra port mappings.** The **Tunnel & identity** drawer maps more loopback ports or Unix sockets into the tunnel, one `virtual:target` per row. The Harness door port stays reserved and duplicate or conflicting ports are rejected. tailcat's `ssh`, `files`, `exec`, `exit-node`, `perf`, and `all` service modes are intentionally not exposed: they would hand the whole network, arbitrary commands, or the filesystem to anyone holding the address. Use the tailcat CLI directly for those.
- **A key allow-list.** The address is the only credential by default. Add client public keys and unauthorized devices are refused during the tailcat handshake.
- **Rotate the address, manage the process.** Start, stop, restart, and rotate in **Settings → Remote Access**; inspect the relay region, recent connections, refusals, and errors.
- **Bring your own relays.** Set an optional DERP map URL when your relays change often; under the stable key the short address and paired devices stay put; leaving it empty keeps the existing map (profile config or the official map).
- **The sidebar row is optional.** A shortcut row sits in the sidebar panel list by default and opens the same page. The **Automation and interface** drawer switches it off; the Settings entry always stays, and a reload applies the change.
- **First visit opens straight in.** The first remote visit shows no DSH login page: the door issues a random HttpOnly capability cookie for this Host and the remote authority and redirects to `./`; later requests use it. Remote browsers are not DSH login or device sessions; DSH's own local Token login still exists, and no token appears in the remote URL.
- **The same page locally and remotely.** The panel works through DSH's owner API, so both views behave alike.

<p align="center">
  <img src="docs/screenshots/06-settings-light.png" alt="Settings room: five folded drawers for tunnel and identity, relay, address and region, access and credentials, and automation; each saves on its own and states its impact" width="860">
</p>

## Install

Requires **DSH 0.4.0-rc.1 or a newer 0.4.x** and **Node 24.22.3+ (24.x) or 26.13.1+** (see `engines` in `package.json`).

0.8.0 no longer supports DSH 0.3.x; Hosts still on 0.3.x should stay on 0.7.0.

Add the plugin to the web profile:

```sh
dsh plugin --profile web add @ds-hu/dsh-tailcat-remote
```

`dsh plugin add` installs the package and reconciles the profile's `dsh.profile.bundles`; there is no manual list to edit. Restart `dsh web` afterwards. Installing the bundle from **Plugin Manager** has the same effect.

### The desktop application

The desktop application runs a profile named `desktop` (`$DSH_HOME/profiles/desktop`). In addition to the two Web bundles it carries the private `@deepseek-ai/dsh-desktop-host` bundle (supplied by the desktop application; do not install or remove it yourself), and the desktop host installs `DesktopAuthentication` after `runProfile`. Its Host listens on an OS-assigned **random port** on `127.0.0.1`; the plugin reads that port at runtime, so **no port configuration is needed**.

1. Open the desktop application once so it initializes the `desktop` profile, then **quit it completely** (on Windows, quit from the tray icon).
2. Install the plugin into the desktop profile, one of:
   - **Recommended:** install `@ds-hu/dsh-tailcat-remote` by package name from the application's **Plugin Manager**. The application runs pnpm, reconciles the target profile's `dsh.profile.bundles`, and applies it after the restart it prompts for.
   - **Manual:** edit `%USERPROFILE%\.dsh\profiles\desktop\package.json` and add the package to both `dependencies` and `dsh.profile.bundles`:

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

     Then run `pnpm install` inside `%USERPROFILE%\.dsh\profiles\desktop` and start the application again.

     An npm-installed `dsh` refuses `--profile desktop`. The command the desktop application can install accepts that profile and, like `dsh plugin add`, reconciles `dsh.profile.bundles` in the target profile. The manual `package.json` path still has to add that entry itself and run `pnpm install`.
3. Open **Settings → Remote Access**, install tailcat and show the address as below, then run `tailcat forward` on the client.

**Desktop notes**

- **Closing the window is not quitting.** On Windows the application keeps running in the system tray, so remote access stays up. Quitting from the tray ends the Host and the tunnel.
- **The address survives upgrades.** A desktop update restarts the Host and briefly interrupts the tunnel; the saved tailcat key does not change, so the same address reconnects. A Host restart also replaces the door capability; remote browsers get a fresh one by reopening the entry URL.
- **A remote visitor gets the ordinary Web GUI.** Desktop-only surfaces (the Browser sidebar tabs, native file dialogs, platform sign-in) exist only inside the desktop window.
- **This is not multi-user isolation.** The desktop window and every remote browser share one Host and one agent session. Remote browsers share one door capability and one owner Peer, not a DSH login session, so DSH device management does not see them. Share the address only with people you trust.

### tailcat installation is managed

Restart `dsh web` and open **Settings → Remote Access**. If the Host has no tailcat, the page shows an install card:

- **Linux / Windows:** click **Install tailcat**. The plugin selects the official tailcat v0.8.0 asset for `process.arch`, downloads it, verifies its SHA-256 against the official `checksums.txt`, and extracts it to `$DSH_HOME/tailcat-remote/bin/`. The system `PATH` is not modified.
- **macOS:** if Homebrew is available, the same button updates Homebrew and installs/upgrades tailcat (0.8.0 or newer), then copies the executable into the managed directory. Intel Macs have no bottle, so Homebrew builds from source and can take several minutes. Without Homebrew, the page shows a clear message and a manual-install link.
- **Your own tailcat:** on startup the plugin checks `PATH` and common package locations (`/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, and so on). It uses an existing install directly and never downloads over it. The diagnostics section shows the executable's source and version.
- **Other platforms or architectures:** install tailcat manually (0.8.0 or newer) from [the upstream instructions](https://github.com/tailscale/tailcat#install), then point `binaryPath` at it. `binaryPath` takes precedence over the managed copy.

<p align="center">
  <img src="docs/screenshots/13-install-banner.png" alt="Overview with tailcat missing: the error phase, the install hint and button, and a ticket placeholder instead of a crash" width="860">
</p>

The managed install only runs after you click the button: there is no background download and no per-platform binary payload in the npm package.

> Automatic installation covers the **Host-side** tailcat server only. The recommended Easy DSH client includes its own tunnel; only the manual-forward path needs tailcat on the client. This plugin does not include a client program.

## Use

1. Restart Harness and open **Settings → Remote Access**, landing on **Overview**.
2. If the panel reports a missing tailcat, open **Diagnostics** and click **Install managed build**; otherwise wait for **Online** and the address (masked by default; choose **Show address** to reveal it). The first start creates a saved key and probes a DERP region, which can take a minute.
3. Install the recommended [Easy DSH](https://github.com/ds-hu/easy-dsh/releases) client; a manual tailcat install plus a browser also works.
4. On the ticket click the highlighted **Show QR code** and scan it with Easy DSH, or copy the address and paste it into Easy DSH's Plugin connection. With the allow-list on, add the client's `nodekey:` public key first under **Settings → Remote Access** in the **Access & credentials** drawer.
5. Open the Harness through Easy DSH once the tunnel settles. Without Easy DSH, use the **Manual forward** command on the ticket:

   ```sh
   tailcat forward tc… 18080:13080
   ```

   Then open `http://127.0.0.1:18080/`; the first visit gets a door capability cookie and jumps into the Web GUI, with no DSH login page; every remote browser on the same authority shares that capability.

<p align="center">
  <img src="docs/screenshots/03-qr-light.png" alt="The ticket with the QR code open: the highlighted Hide QR code row sits above the manual forward command, with the Easy DSH hint beside the code" width="720">
</p>

### Custom DERP map (optional)

Tailcat's official relays are the default; leaving this empty keeps the plugin's behavior exactly as before. If your domestic relays change often and do not have stable hostnames, set a DERP map URL in the **Relay** drawer under **Settings → Remote Access**:

- **The address stays stable.** Saving restarts the tunnel to read the map (when it is running), but never regenerates the tailcat key; with the stable key, paired devices keep the same address.
- **The map must contain the saved key's relay region** (the "Relay region" in diagnostics). If the current region is `304`, the map must define `304`; on a mismatch tailcat cannot establish the tunnel and the plugin restores the previous map.
- The address stays short and references the region by ID. Clients must use the same map:

  ```sh
  TAILCAT_DERPMAP_URL=https://relay.example.com/derpmap.json \
    tailcat forward tc… 18080:13080
  ```

  Or expand the address once with `tailcat --derpmap-url=… resolve tc…` and forward the self-contained result. On Windows PowerShell use `$env:TAILCAT_DERPMAP_URL="…"`.
- The QR code only carries the address, not the map URL; scanning clients still need `TAILCAT_DERPMAP_URL`.
- Clients must be able to reach the URL too. Changing relays only changes the map JSON, not the plugin. HTTP maps can be tampered with; prefer HTTPS.

A minimal map:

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

Replace `RegionID` with the saved key's region ID and the node with your relay; `HostName` accepts a hostname or an IP address, and `RegionCode` / `RegionName` are display labels. To keep the official relays as a fallback, include their regions in the same JSON (the address still pins one region).

## Recommended clients

If you would rather not install tailcat and run `tailcat forward` on the client device, two clients can connect on their own:

- **[Easy DSH](https://github.com/ds-hu/easy-dsh)** — an unofficial Flutter client for DSH on Android, iOS, macOS, Windows and Linux. Choose **Remote connection → Plugin connection (recommended)**, then scan the QR code or paste the `tc…` address from the panel; the built-in tailcat tunnel handles traversal and the wire shows live whether the path is direct or relayed. With the allow-list on, add the client's `nodekey:` public key to the panel first.
- **[Cuplivo](https://github.com/cuplivo/cuplivo)** — a community fork of Kelivo, a cross-platform LLM client. Add the remote DSH as an assistant and open its WebUI through the tailcat address this plugin publishes; other models can live in the same client.

Both are third-party projects with no affiliation or endorsement from DeepSeek; installers, platform support and version requirements are up to their own repositories.

## Security

The tailcat address is a credential. In address-only mode, anyone who has it can pass the door; the first visit automatically receives the random capability cookie for that Host and remote authority. Every remote browser on the same authority shares that capability and one owner Peer. They are not DSH login or device sessions, and DSH device management cannot list or revoke them. Real access control is the tailnet address plus the client public-key allow-list.

- Pair the address with a key allow-list: run `tailcat genkey --client --key=client-default` on the client and add the printed public key on the page.
- Rotating the address invalidates the old one immediately. It does not rotate the door capability: that changes only when the Host or plugin reloads. DSH device/session management neither lists nor revokes these remote browsers; to take access back, remove client public keys, tighten the allow-list, stop the tunnel, or reload the Host/disable the plugin.
- Do not expose port 3080 directly. The plugin lets tailcat reach a single 0600 Unix-socket door and opens no public listener.
- If the Web listener uses HTTPS, the door refuses to start (`door-tls-unsupported`); the door is a plain-HTTP remote endpoint with no TLS termination.
- The desktop application adds no network exposure: its Host still listens on a random loopback port, and on Windows the door still binds only `127.0.0.1:13080`. It usually stays in the tray, though, so the tunnel is on by default; quitting from the tray removes that path.

The full threat model, limitations, and checklist are in [Security](docs/SECURITY.md).

## Docs

- [Technical notes](docs/TECHNICAL.md): door, supervisor, request path, lifecycle, failure modes.
- [Host ↔ panel contract](docs/CONTRACT.md): JSON API, state fields, error codes.
- [Security](docs/SECURITY.md): trust boundaries, credentials, rotation, limitations.
- [Design scope](docs/SCOPE.md) (Chinese): the two jobs this plugin does, the deviations kept on purpose, and the checks before changing code.
- [NOTICE](NOTICE): tailcat, the shared `tailcat-webui` core, and the cat icon.

## License

MIT — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
