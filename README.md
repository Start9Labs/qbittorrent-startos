<p align="center">
  <img src="icon.svg" alt="qBittorrent Logo" width="21%">
</p>

# qBittorrent on StartOS

> Everything not listed in this document should behave the same as upstream
> qBittorrent. If a feature, setting, or behavior is not mentioned here, the
> upstream documentation is accurate and fully applicable — see the
> Documentation section of `instructions.md` for links.

[qBittorrent](https://github.com/qbittorrent/qBittorrent) is a BitTorrent client with a web interface. This package generates the Web UI password rather than shipping a default, makes logins work behind StartOS's reverse proxy, and can save downloads onto a StartOS shared volume or straight into NextExplorer or FileBrowser Quantum, so other services can use them.

- **Upstream repo:** <https://github.com/qbittorrent/qBittorrent>
- **Wrapper repo:** <https://github.com/Start9Labs/qbittorrent-startos>

---

## Table of Contents

- [Image and Container Runtime](#image-and-container-runtime)
- [Volume and Data Layout](#volume-and-data-layout)
- [File Models](#file-models)
- [Dependencies](#dependencies)
- [Network Access and Interfaces](#network-access-and-interfaces)
- [Installation and First-Run Flow](#installation-and-first-run-flow)
- [Actions](#actions)
- [Tasks](#tasks)
- [Health Checks](#health-checks)
- [Backups and Restore](#backups-and-restore)
- [Limitations and Differences](#limitations-and-differences)
- [Quick Reference for AI Consumers](#quick-reference-for-ai-consumers)

---

## Image and Container Runtime

The LinuxServer image, not started directly.

| Property      | Value                                                    |
| ------------- | -------------------------------------------------------- |
| Image         | `linuxserver/qbittorrent`                                |
| Architectures | x86_64, aarch64                                          |
| Command       | A wrapper script, which then `exec`s the image's `/init` |

| Subcontainer      | Purpose                                       |
| ----------------- | --------------------------------------------- |
| `qbittorrent-sub` | The `primary` daemon — the one to `attach` to |

**The wrapper script is where all of this package's configuration happens**, and it runs inside the container as PID 1 before s6-overlay takes over. It has to: `/config/qBittorrent` is owned by the container's `PUID`, which the service context cannot write to, and qBittorrent rewrites its own config on shutdown, so anything written while it runs is lost. `runAsInit` keeps s6 as PID 1 after the handoff.

What the script does on every boot:

- **Seeds a config on first boot.** The seed and boot-time upserts populate the required settings before qBittorrent starts; qBittorrent preserves an existing file rather than re-deriving defaults.
- **Upserts the settings this package owns** into the existing file — the Web UI access settings, peer listen and announce ports, disabled automatic port forwarding, the save paths, the password hash, and the Web API key — preserving everything you have changed in the Web UI.
- **Creates and chowns the download directories** to the runtime user. Directory preparation does not follow symlinks or change ownership recursively.
- **Clears qBittorrent's stale single-instance lock.** See [Health Checks](#health-checks) — this one is worth understanding.
- **Tails qBittorrent's log file to stdout**, because `qbittorrent-nox` writes only to a file and the service log would otherwise go silent after the image's banner.

The Web UI access settings are re-applied on every boot and are not yours to change:

| Key (`[WebUI]`)                                           | Value              | Why                                                                                                                  |
| --------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `CSRFProtection`                                          | `true`             | Refuses cross-site requests; the session cookie gets `SameSite=Lax`                                                  |
| `SecureCookie`                                            | `true`             | The session cookie is `Secure` on HTTPS addresses                                                                    |
| `LocalHostAuth`                                           | `true`             | Loopback clients sign in like everyone else                                                                          |
| `AuthSubnetWhitelistEnabled`                              | `false`            | No address range skips the login                                                                                     |
| `ReverseProxySupportEnabled`, `TrustedReverseProxiesList` | `true`, `10.0.3.1` | The StartOS proxy (`sdk.getOsIp`) is the only source trusted for `X-Forwarded-For` and `X-Forwarded-Proto`           |
| `Username`                                                | `admin`            | The name the password action reports                                                                                 |
| `HostHeaderValidation`                                    | `false`            | qBittorrent rejects a `Host` whose port differs from its own 8080, and StartOS serves the UI on other external ports |

StartOS's HTTP proxy passes the browser's `Host` through unchanged and connects to the container from `10.0.3.1`, adding `X-Forwarded-For` with the client's address and, on HTTPS addresses, `X-Forwarded-Proto: https`; it strips any `X-Forwarded-*` header the client sent. qBittorrent therefore compares each request's `Origin` with its own `Host`, sees each client's real address (so a failed-login ban affects only that client), and marks the cookie `Secure` over HTTPS. Requests with the Web API key skip the cross-site check, as upstream does.

The password and access settings live in `[WebUI]`; peer ports live in `[BitTorrent]`, and automatic port forwarding is disabled in `[Network]`. The wrapper also updates legacy `[Preferences]` entries for managed Web UI and network settings if present: upstream's config migration copies those entries over the canonical ones before removing them. Download paths use only the `[BitTorrent]` session keys.

## Volume and Data Layout

Two volumes. `main` is mounted twice at different subpaths, its root unmounted; `public` is not mounted here.

| Volume   | Mount Point                      | Purpose                                                                   |
| -------- | -------------------------------- | ------------------------------------------------------------------------- |
| `main`   | its `config/` at `/config`       | `qBittorrent.conf`, categories, RSS feeds, logs                           |
| `main`   | its `downloads/` at `/downloads` | Downloaded content and incomplete files, when saving locally              |
| `main`   | its root, not mounted            | `store.json`                                                              |
| `public` | not mounted                      | `api-key` and `download-location.json`, for dependents to mount read-only |

The downloads mount matters more than it looks: the image's default save path is `/downloads`, and without a volume there the content would land on the container's ephemeral filesystem and vanish on every restart.

Every shared volume granted to qBittorrent is mounted at `/mnt/volumes/<volume name>`, read-write or read-only as granted, whatever the download target; a volume chosen as the download location must be read/write, and the local `downloads/` subpath then sits unused. The path is the same one Sonarr, Radarr, Lidarr and Bazarr mount the volume at, which is what lets them import a finished download by the path qBittorrent reports. Local and attached-drive volumes map uid 1000 like the package's own volumes. On a network (CIFS) volume files appear owned by `nobody` with open permissions and cannot be chowned; the wrapper's chown is allowed to fail.

**A rename is followed.** The mountpoint carries the volume's name, and qBittorrent records absolute paths, so `store.json` remembers the name last synchronized into its paths for each volume id. The `volume-paths` oneshot synchronizes every granted volume together, including offline ones: it rewrites the old prefix to the new one in every torrent's resume data (`BT_backup/*.fastresume`: `save_path`, `qBt-savePath`, `qBt-downloadPath`), in `categories.json`, `watched_folders.json`, `rss/download_rules.json`, in QSettings-encoded values in `qBittorrent.conf`, and in the `.torrent` backup paths in `BackupTorrentFiles.db`. No file on the shared volume is touched. The wrapper uses the same QSettings string codec for its save paths, preserving volume names and subfolders containing commas, quotes or backslashes.

Running as qBittorrent's UID and GID, the script durably prepares replacement contents and database row assignments in `/config/.volume-rename.json` before changing any recorded paths. An interrupted batch replays those results rather than transforming already-renamed paths again. The oneshot persists each returned name map and acknowledges it to the script before starting qBittorrent; a pending batch finishes before another begins. The acknowledged journal stays available to recover a lost name-history write. When a grant is removed, its recorded paths move to the unusable prefix `/dev/null/shared-volumes/<id>` before the daemon can use any mount with the old name. Granting the same volume again restores those paths under its current name. The active name map only keeps current grants.

When downloads are routed to NextExplorer or FileBrowser Quantum, that service's data volume is additionally mounted **read-write** at `/mnt/nextexplorer` or `/mnt/filebrowser`, and the local `downloads/` subpath sits unused. NextExplorer's volume root holds one directory per location (each is listed under Locations in NextExplorer), so its subfolder starts with a location name — `Files/qbittorrent` by default.

## File Models

Three models, none of them qBittorrent's config — that file is written by the wrapper script inside the container, not by a file model.

| File                                | Format | Modelled                  | Written by                                           |
| ----------------------------------- | ------ | ------------------------- | ---------------------------------------------------- |
| `store.json`                        | JSON   | Yes — `FileHelper.json`   | The two actions; init (`apiKey`)                     |
| `api-key` (`public`)                | text   | Yes — `FileHelper.string` | Every init, from `store.json` `apiKey`               |
| `download-location.json` (`public`) | JSON   | Yes — `FileHelper.json`   | Init, reactively from the download-location settings |

| Key                   | Set by                | Notes                                                                              |
| --------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `adminPasswordHash`   | Set Admin Password    | The PBKDF2 value only — **the plaintext is never stored**                          |
| `apiKey`              | Init, when missing    | The Web API key: `qbt_` plus 28 letters and digits, the format qBittorrent accepts |
| `downloadTarget`      | Set Download Location | `local`, `volume`, `nextexplorer` or `filebrowser`                                 |
| `sharedVolumeId`      | Set Download Location | The chosen shared volume's stable id, never its name                               |
| `sharedVolumeNames`   | Every start           | Volume id to its synchronized path name, including offline grants                 |
| `sharedVolumeSubpath` | Set Download Location | Kept across a switch away, so it reappears                                         |
| `incompleteOnLocal`   | Set Download Location | With a shared volume: unfinished downloads stay on `main` until complete           |
| `nextexplorerSubpath` | Set Download Location | Kept across a switch away, so it reappears                                         |
| `filebrowserSubpath`  | Set Download Location | Kept across a switch back to local, so it reappears                                |

The password hash, API key, download target, and resolved download path are read reactively, and so are the shared-volume grants; changing them, including a rename, restarts the service to apply the change, since the wrapper script only runs at boot. The wrapper upserts `apiKey` as `WebUI\APIKey`, so a key rolled or deleted in the Web UI is restored on the next start.

**qBittorrent owns the download location.** `download-location.json` publishes `{ "downloadPath": "/mnt/nextexplorer/Files/qbittorrent" }` (or the selected `/mnt/filebrowser/...` path) on `public`; private local storage publishes `{ "downloadPath": null }`. A shared-volume target also publishes a null `downloadPath`, plus `"sharedVolume": { "id": "<volume id>", "subpath": "qbittorrent" }` (null for every other target): grants do not pass through dependency mounts, so a dependent needs its own grant to that volume and mounts it itself, and a dependent that predates the key sees the same thing as local storage. The path is the absolute shared root used by qBittorrent, with the same defaults and leading/trailing slash trimming. It resolves only in a dependent that mounts the same file manager volume at the same mountpoint, exported as `nextexplorerMountpoint` and `filebrowserMountpoint` from `startos/utils.ts`; a missing or invalid `downloadPath` reads as null. It represents persisted intent, not daemon availability, and init keeps it current even while qBittorrent is stopped. Dependents mount `public` read-only and read this file rather than changing qBittorrent's global save path. The model exports `downloadLocationFile`, `downloadLocationShape`, and `downloadLocationJson` from `startos/fileModels/downloadLocation.ts`; `resolveSharedDownloadPath` and `resolveSharedVolumeTarget` in `startos/utils.ts` own the resolution. This file contains no credentials.

**The password is stored the way qBittorrent stores it, not as a hash of convenience.** qBittorrent 4.2+ expects PBKDF2-HMAC-SHA512 with a random salt, 100,000 iterations, and a 64-byte key, framed as `@ByteArray(<salt>:<key>)`. A plain hash written to the older key is silently ignored — the login just fails with no error.

**`qBittorrent.conf` is yours** apart from the keys listed above. Change anything else in the Web UI and it survives, because the script upserts rather than rewrites.

Completed files can be downloaded directly through the Web UI: select a torrent, open its **Content** tab, and right-click one completed file to choose **Download**. NextExplorer and FileBrowser Quantum remain optional for broader file management.

## Dependencies

Two, both optional, and each only while it is the chosen download target. A shared volume is not a dependency: it needs StartOS 0.4.3 and a read/write grant, nothing installed.

| Dependency     | Kind     | Version range               | Required                              |
| -------------- | -------- | --------------------------- | ------------------------------------- |
| `nextexplorer` | `exists` | `>=2.2.7:0`                 | Only while downloads are routed there |
| `filebrowser`  | `exists` | `>=#quantum:2.0.2-stable:3` | Only while downloads are routed there |

qBittorrent writes into the target's volume whether or not that service is running, so it only needs to be installed for the volume to exist. Declaring it this way drives the "isn't installed" warning without ever blocking qBittorrent's own startup. FileBrowser Quantum keeps its files in its `data` volume.

**The services agree on a uid.** NextExplorer and FileBrowser Quantum both serve their volume as uid 1000, which is the same uid qBittorrent's `PUID` drops to, so files qBittorrent writes there are immediately readable and manageable in that service with no permission work.

## Network Access and Interfaces

Two interfaces, and they exist for opposite reasons.

| Interface        | Id     | Type | Internal port | Masked | Description                         |
| ---------------- | ------ | ---- | ------------- | ------ | ----------------------------------- |
| Web UI           | `ui`   | ui   | 8080          | No     | The qBittorrent web interface       |
| BitTorrent Peers | `peer` | p2p  | 6881          | Yes    | Inbound BitTorrent peer connections |

**The peer port is raw TCP and is masked**, since there is nothing for a person to open. Without it qBittorrent can still make outbound connections, but no remote peer can connect in — which usually means noticeably worse performance on a swarm.

**Dependents connect with the Web API key, not the password.** `api-key` on the `public` volume holds the bare key, no newline; a dependent mounts `public` read-only and sends `Authorization: Bearer <key>` to the Web UI's bridge address, resolved from the host id and port `startos/utils.ts` exports as `uiHostId` and `uiPort`. A key session reaches the Web API but not `auth/` or the static UI.

**The peer listener stays on internal port 6881.** StartOS prefers external port 6881 but can assign another. `main` reactively reads `peer-multi`'s `bindings[peerPort].net.assignedPort`; a change restarts the daemon. On every boot, the wrapper pins `Session\Port` to the internal `peerPort` and sets `Session\AnnouncePort` to the assigned external port. qBittorrent passes that override to libtorrent for tracker and DHT announcements. **Limitation:** libtorrent 2.1.2 ignores this override in its outgoing peer extension handshake, which still reports 6881; peers can propagate that incorrect endpoint through PEX. The listener must not follow the external assignment: StartOS still forwards to internal 6881. Automatic port forwarding (UPnP/NAT-PMP) and legacy random-port selection are disabled; StartOS owns the mapping.

## Installation and First-Run Flow

Install starts the service and raises a `critical` task: set the admin password. **The Web UI is unusable until you do** — the package ships no default credential, and the config carries an empty password.

Running that action generates a 32-character password, shows it once, and restarts the service so the wrapper script writes it into the config. The username is always `admin`.

Downloads go to this service's own volume unless you say otherwise. To keep them where other services and devices can reach them, give qBittorrent read/write access to a shared volume, or install NextExplorer (or FileBrowser Quantum), and run Set Download Location.

## Actions

Two actions, both available whether or not the service is running, and both applied by the restart they trigger.

### Set Admin Password / Reset Admin Password

One action whose name flips once a password exists.

- **What it changes:** `adminPasswordHash` in `store.json`; the wrapper script writes it into `qBittorrent.conf` on the next boot, along with the access settings above, so the new password and `admin` are the only way in.
- **Cost:** seconds, then a restart.
- **Repeat safety:** safe to re-run; each run generates a fresh password and invalidates the previous one. Once a password exists, StartOS asks for confirmation before running it.
- **Outputs:** the username and password, masked and copyable. **The plaintext is shown once and stored nowhere** — running the action again is the only recovery.

### Set Download Location

Local storage, or a subfolder on a shared volume or inside NextExplorer or FileBrowser Quantum.

- **Shared volume choices** are the volumes currently granted to qBittorrent, listed by mount path and stored by id. Read-only grants are listed but cannot be chosen, and with no grant the field is disabled with a pointer to StartOS's Shared Volumes controls. The action re-checks the grant when it runs and fails if the volume is no longer granted read/write.
- **Keep Unfinished Downloads on Local Storage**, offered with a shared volume: sets qBittorrent's default incomplete folder to `/downloads/incomplete` on the `main` volume and switches it on, so a download using that folder is moved to the shared volume when it completes. Onto a different filesystem — an external drive or a network share — that move copies the finished file sequentially instead of writing scattered pieces. A local shared volume is on the same btrfs filesystem as `main`, where the move can use a reflink. Unfinished downloads on `main` are in this service's backup. Switching it off, or choosing another target, returns the incomplete folder to `<save path>/incomplete` and restores the previous enabled setting saved in `/config/.incomplete-on-local`.
- **What it changes:** `downloadTarget` and the matching subpath in `store.json` (plus `sharedVolumeId` for a shared volume); through them the container's mounts, the save path, the public download-location export, and the package's dependency.
- **Cost:** seconds, then a restart.
- **Repeat safety:** idempotent. Switching back to local leaves the stored subfolder alone, so it reappears if you switch back again.
- **Existing downloads do not move.** The new path applies to what qBittorrent saves from then on; files already on the old path stay there, and torrents still seeding from it keep pointing at it.
- **The subfolder is created automatically**, and chowned so both services can use it.
- **Input rules:** no subfolder may start with `/` or contain a `..` folder. A value stored before this rule still works, since `main` trims leading and trailing slashes; the rule applies the next time the action is run.

## Tasks

One task, and it can come back.

| Task               | Severity   | Raised when                      | Cleared when    |
| ------------------ | ---------- | -------------------------------- | --------------- |
| Set Admin Password | `critical` | Whenever no password hash is set | The action runs |

Checked on every init, not just at install — clearing the hash brings the task back. `critical` because there is no default credential: without it the Web UI cannot be signed into at all.

## Health Checks

One check on the only daemon, one that replaces it when a shared-volume download target cannot be used, and one for the shared volumes while any is granted.

| Check               | Displayed           | Method                                                   |
| ------------------- | ------------------- | -------------------------------------------------------- |
| `primary`           | "Web Interface"     | Port 8080 is listening                                   |
| `download-location` | "Download Location" | Always failing; present only instead of `primary`, below |
| `shared-volumes`    | "Shared Volumes"    | Names the mounted volumes, or fails naming offline ones  |

**qBittorrent is not started when its shared volume cannot be written.** If the chosen volume's grant has been revoked, changed to read-only, or the volume is offline (an unplugged drive, an unreachable share), `main` starts no daemon and reports `download-location` as failing with the reason, rather than letting every torrent error against a missing or read-only path. The grants are read reactively, so restoring read/write access or the volume coming back restarts the service into its normal state; choosing another target with Set Download Location does the same. A granted volume that is offline but is not the download location only fails `shared-volumes`; qBittorrent runs, and torrents saved there show missing files until it is back.

qBittorrent binds quickly, so a failure means it did not start. One cause is worth knowing because it presents as nothing at all:

**The stale-lock crash loop.** `qbittorrent-nox` writes a Qt lock file and an IPC socket to enforce one instance per profile, and removes them only on a clean exit. StartOS stops a service by SIGKILLing the container, so they survive. On the next boot the container's PID namespace resets and `qbittorrent-nox` reclaims the very same low PID the stale lock recorded — so the "is the owner still alive?" check sees a live process, concludes another instance is running, and **quits immediately with exit code 0** before binding the port. The result is a silent loop: the health check says "not ready" forever while the process restarts about once a second, with no error anywhere.

The wrapper script deletes both artifacts on every boot, which is safe because StartOS already guarantees one instance per subcontainer and nothing is running at that point.

Because the script also tails qBittorrent's own log to stdout, the service log carries its real diagnostics rather than going quiet after the image's banner.

## Backups and Restore

The `main` volume is copied wholesale — `sdk.Backups.ofVolumes('main')`. No dump step and nothing excluded. The `public` volume is not backed up; init regenerates `api-key` and `download-location.json` from `store.json`.

- **Included:** `qBittorrent.conf` with the password hash and every Web UI setting, the torrent state, categories, RSS feeds, logs, `store.json` (so the API key survives a restore), **and every locally-saved download**.
- **Size:** with local downloads, this backup is as large as your download directory. Routing downloads to NextExplorer or FileBrowser Quantum moves that bulk into that service's backup instead — those files are outside this volume and are never captured here. Downloads on a shared volume are in no service's backup: a shared volume is its own item in a StartOS backup and is selected there.
- **Restore:** complete, and no task is raised — the password comes back with the store. Torrents resume against whatever save path is configured. A shared volume restored from backup is a new volume with a new id and no grants, so after restoring one, grant it to qBittorrent and run Set Download Location again; until then the Download Location check fails. Redirect torrents with detached paths to the restored volume in the Web UI.

## Limitations and Differences

1. **No default credential.** The Web UI is unusable until the password action is run, and the password is shown once.
2. **The Web UI's access settings are fixed.** The password is always required, from every address, for the username `admin`; cross-site requests are refused; host-header validation is off.
3. **qBittorrent's config is written from inside the container at boot.** A change made in the Web UI to one of the package-owned keys is overwritten on the next restart.
4. **Changing the download location does not move existing files.**
5. **Downloads routed to a shared volume, NextExplorer or FileBrowser Quantum are not in this service's backup.**
6. **The peer port is masked** and is not meant to be opened in a browser.
7. **No riscv64 build.** x86_64 and aarch64 only.
8. **Resume paths are synchronized only with the default resume storage.** With qBittorrent's experimental SQLite resume-data storage, renaming a volume or removing its grant leaves torrents pointing at the old path; update the affected torrents' locations before reusing that name.
9. **Shared volumes need StartOS 0.4.3 or later**, which this package requires.

---

## Quick Reference for AI Consumers

```yaml
package_id: qbittorrent
image: linuxserver/qbittorrent
architectures:
  - x86_64
  - aarch64
subcontainers:
  - qbittorrent-sub # the only container
volumes:
  main: its config/ at /config, its downloads/ at /downloads; store.json unmounted
  shared volumes: every granted one at /mnt/volumes/<name>, read-write or read-only as granted
  public: api-key and download-location.json, unmounted; dependents mount it read-only
file_models:
  - store.json # qBittorrent.conf is written by the wrapper script, not modelled
  - public/api-key # the Web API key dependents mount read-only
  - public/download-location.json # downloadPath: absolute file-manager root or null; sharedVolume: { id, subpath } or null
startos_managed_env_vars:
  - PUID
  - PGID
  - TZ
  - WEBUI_PORT
  - QBT_PEER_PORT # internal listener from peerPort
  - QBT_ANNOUNCE_PORT # reactive external assignment from peer-multi
  - QBT_PROXY_IP # sdk.getOsIp, the only trusted reverse proxy
  - QBT_PW_HASH # the PBKDF2 value; empty until the password action runs
  - QBT_API_KEY # the Web API key from store.json
  - QBT_SAVE_PATH # resolved from the download-location action
  - QBT_TEMP_PATH # /downloads/incomplete when unfinished downloads are kept on local storage, else empty
dependencies:
  - nextexplorer # optional, exists, >=2.2.7:0; only while it is the download target
  - filebrowser # optional, exists, >=#quantum:2.0.2-stable:3; only while it is the download target
interfaces:
  ui: { type: ui, port: 8080 }
  peer: { type: p2p, port: 6881 } # masked; raw TCP
actions:
  - set-admin-password # name flips Set/Reset
  - set-download-location
tasks:
  - { action: set-admin-password, severity: critical } # re-raises whenever unset
health_checks:
  - primary # displayed "Web Interface"
  - download-location # failing, replaces primary while the chosen shared volume is revoked, read-only or offline
  - shared-volumes # displayed "Shared Volumes"; only while a volume is granted
```
