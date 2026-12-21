/**
 * CI-only boot of a web-derived approximation of the Electron-owned `desktop`
 * profile without Electron.
 *
 * The public `dsh` CLI refuses `--profile desktop` ("managed exclusively by the
 * Electron application"), so this script calls the public entries the desktop
 * carrier calls:
 *
 *   loadLayeredEnv('dsh')  →  loadProfileDirectory(...)  →  runProfile(...)
 *
 * with the desktop's loopback, OS-assigned port, and no-open arguments. The
 * target desktop profile also carries the private
 * `@deepseek-ai/dsh-desktop-host` bundle, and the desktop host installs
 * `DesktopAuthentication` after `runProfile`; neither is available here. This
 * profile is created from the web template under the `desktop` name, so the
 * remote-access plugin sees a real `desktop` profile name and Web listener, but
 * the boot is an approximation of the desktop target. The native window, its
 * IPC carriers, and the packaged `dsh-app://` document are absent as well.
 *
 * The process stays alive until it receives SIGTERM/SIGINT, which `runProfile`
 * already routes through the profile's graceful shutdown.
 *
 * Required environment:
 *   DSH_HOME          throwaway Harness home holding `profiles/desktop`
 *   DSH_INSTALL_ROOT  installed `@deepseek-ai/dsh` package directory
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const installRoot = process.env.DSH_INSTALL_ROOT;
if (!installRoot) throw new Error('DSH_INSTALL_ROOT must point at the installed @deepseek-ai/dsh package');
if (!process.env.DSH_HOME) throw new Error('DSH_HOME must name a throwaway Harness home');

// Resolve the two packages through the installation itself, so the script uses
// the same copies and versions the CLI and the desktop carrier would load.
const requireFromInstallation = createRequire(path.join(installRoot, 'package.json'));
const modules = [
  await import(pathToFileURL(requireFromInstallation.resolve('@deepseek-ai/dsh-app-boot')).href),
  await import(pathToFileURL(requireFromInstallation.resolve('@deepseek-ai/dsh/profile-boot')).href),
];
const [{ loadLayeredEnv, loadProfileDirectory, reportSkippedBundles }, { runProfile }] = modules;

const installAnchor = path.join(installRoot, 'package.json');
const profile = loadProfileDirectory('dsh', path.join(process.env.DSH_HOME, 'profiles', 'desktop'), installAnchor);
reportSkippedBundles('dsh', profile);

await runProfile({
  environment: loadLayeredEnv('dsh'),
  profile: 'desktop',
  resolvedProfile: { profile, installAnchor },
  patchFiles: [],
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
});
