# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

**Start every task at the recipe index** — `../start-technologies/projects/start-sdk/docs/src/recipes.md`
(or <https://docs.start9.com/packaging/recipes.html>). It maps an intent ("prompt the user to create
admin credentials", "expose a web UI") to the constructs, the reference pages, and a named production
package to copy. Find the recipe before you read this package's neighbours: a package you reach by
grepping may be non-conformant, and the recipe outranks it.

Freshly scaffolded? Work the
[New Package Checklist](../start-technologies/projects/start-sdk/docs/src/new-package-checklist.md)
(or <https://docs.start9.com/packaging/new-package-checklist.html>) from top to bottom. It is a
guide page, not a file in this repo — read it, don't copy it in.

Keep `README.md` (technical reference for an AI support or administering agent) and
`instructions.md` (end-user docs) in sync with your changes. This file restates neither:
whoever changes the package has both, so it carries only what they don't — repo mechanics,
a change that looks right and is not, where the next thing gets added, a naming trap, a
build or test invocation particular to this repo.

**Fix a defect you spot rather than reporting it** — you have the package open and the
context to be sure. File **a GitHub issue on this repo** only when the call isn't yours to
make: you can't pin the cause down, two defensible fixes exist, or it's too large to ride on
the work in hand. An open issue is a report, not a queue — implement one when you're asked
to or when it's labelled `Approved`, then close it with `Closes #<n>`.

Don't record work in the repo instead: no `TODO.md`, no `NOTES.md`, no `PLAN.md`. What you
verified, tried, and decided belongs in the commit message and the PR body.

## This repo

- **Never store the plaintext password.** `adminPasswordHash` holds only the PBKDF2 value `qbPasswordPbkdf2` produces; qBittorrent silently ignores a plain hash.
- **Keep the first-boot seed in `configure-webui.sh` a complete config.** qBittorrent never re-derives defaults for a config file that exists.
- **Don't drop the `lockfile`/`ipc-socket` deletion or the log tail from `configure-webui.sh`.** The first prevents a silent crash loop after a SIGKILL; the second is the service's only log.
- **Never change `sharedVolumePath`, and store a volume's id, not its name.** Sonarr, Radarr, Lidarr and Bazarr mount each volume at the same path and import by the path qBittorrent reports; `sharedVolumeNames` is keyed by id so a rename can be told from a new volume.
- **A new place qBittorrent records an absolute path goes into `rename-volume-paths.py`.** Anything it misses points at the old name after a volume is renamed.
- **Don't start the daemon when the chosen shared volume fails to mount.** `configure-webui.sh` would `mkdir -p` the save path on the container's ephemeral filesystem or die on the read-only placeholder; `main` returns only the failing `download-location` check instead.
- **Keep the peer listener on `peerPort`.** `Session\AnnouncePort` follows StartOS's external assignment; changing only the listener breaks forwarding.
