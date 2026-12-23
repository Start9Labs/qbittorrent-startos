# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

## This repo

- **Never store the plaintext password.** `adminPasswordHash` holds only the PBKDF2 value `qbPasswordPbkdf2` produces; qBittorrent silently ignores a plain hash.
- **Don't drop the `lockfile`/`ipc-socket` deletion or the log tail from `configure-webui.sh`.** The first prevents a silent crash loop after a SIGKILL; the second is the service's only log.
- **Never change `sharedVolumePath`, and store a volume's id, not its name.** Sonarr, Radarr, Lidarr and Bazarr mount each volume at the same path and import by the path qBittorrent reports; `sharedVolumeNames` is keyed by id so a rename can be told from a new volume.
- **A new place qBittorrent records an absolute path goes into `rename-volume-paths.py`.** Anything it misses points at the old name after a volume is renamed.
- **Don't start the daemon when the chosen shared volume fails to mount.** `configure-webui.sh` would `mkdir -p` the save path on the container's ephemeral filesystem or die on the read-only placeholder; `main` returns only the failing `download-location` check instead.
- **Keep the peer listener on `peerPort`.** `Session\AnnouncePort` follows StartOS's external assignment; changing only the listener breaks forwarding.
