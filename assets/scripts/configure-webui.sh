#!/bin/sh
# Prepare qBittorrent.conf, then hand off to the image's real entrypoint.
#
# This runs INSIDE the container (as PID 1, before s6-overlay), so it writes
# the config with the right path and ownership — the StartOS host/service
# context cannot write into /config/qBittorrent, which the container owns as
# PUID. Writing here, before qBittorrent starts, also avoids qBittorrent's
# on-shutdown config rewrite clobbering our changes.
#
# - qBittorrent preserves an existing config instead of re-deriving defaults.
# - The WebUI access settings are re-applied on every boot: the password is
#   always required, cross-site requests are refused, and only the StartOS
#   proxy (QBT_PROXY_IP) is trusted for the client address and scheme.
# - The admin password (qBittorrent PBKDF2, already framed) arrives via the
#   QBT_PW_HASH env var, set by main.ts from the store; empty until the user
#   runs the "Set Admin Password" action.
# - The save path arrives via QBT_SAVE_PATH (set by main.ts from the "Set
#   Download Location" action): /downloads for local storage,
#   /mnt/volumes/<volume name>/<subfolder> on a shared volume, or
#   /mnt/filebrowser/<subfolder> when downloads are routed into FileBrowser Quantum.
#   It is upserted on every boot so switching location takes effect, and the
#   directory is created + chowned to PUID:PGID so qBittorrent can write it and
#   FileBrowser Quantum (which runs as the same uid 1000) can read it.
# - It clears qBittorrent's stale single-instance lock (see below) so the Web
#   UI can never get stuck in an invisible crash loop after an unclean stop.
# - It forwards qBittorrent's own log file to stdout so the service's runtime
#   logs are visible in `start-cli package logs` (qbittorrent-nox otherwise
#   only writes to a file, leaving the StartOS log silent).
#
set -e

: "${QBT_PEER_PORT:?Missing internal peer port}"
: "${QBT_ANNOUNCE_PORT:?Missing assigned peer port}"
: "${QBT_PROXY_IP:?Missing StartOS proxy address}"

CONF=/config/qBittorrent/qBittorrent.conf
mkdir -p /config/qBittorrent

# Resolve the save path; strip any trailing slash so we can re-append cleanly.
SAVE="${QBT_SAVE_PATH:-/downloads}"
SAVE="${SAVE%/}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

# Ensure the download dirs exist and are owned by the qBittorrent runtime user.
# (This script runs as root before s6 drops to PUID:PGID.) Non-recursive so we
# never rewrite ownership of a large pre-existing download tree.
# Unfinished downloads sit beside the finished ones unless QBT_TEMP_PATH puts
# them on this service's own volume.
TEMP="${QBT_TEMP_PATH:-$SAVE/incomplete}"
TEMP="${TEMP%/}"
mkdir -p "$SAVE" "$TEMP"
chown "$PUID:$PGID" "$SAVE" "$TEMP" 2>/dev/null || true

if [ ! -f "$CONF" ]; then
  cat > "$CONF" <<'QBT_SEED_EOF'
[BitTorrent]
Session\DefaultSavePath=/downloads/
Session\TempPath=/downloads/incomplete/

[LegalNotice]
Accepted=true

[WebUI]
Address=*
ServerDomains=*
QBT_SEED_EOF
fi

# Upsert `key=value` into a named `[Section]`, preserving everything else.
# Section, key, and value are passed through the environment (not awk -v) so
# backslashes and the base64/@ByteArray password value are taken literally.
upsert() {
  QBT_S="$1" QBT_K="$2" QBT_V="$3" awk '
    function emit(){ print ENVIRON["QBT_K"] "=" ENVIRON["QBT_V"]; done=1 }
    BEGIN{ done=0; ins=0; sec="[" ENVIRON["QBT_S"] "]" }
    $0==sec{ print; ins=1; next }
    /^\[/{ if(ins && !done) emit(); ins=0; print; next }
    { k=ENVIRON["QBT_K"]
      if(ins && substr($0,1,length(k)+1)==k"="){ if(!done) emit(); next }
      print }
    END{ if(!done){ if(!ins) print sec; emit() } }
  ' "$CONF" > "$CONF.tmp" && mv "$CONF.tmp" "$CONF"
}

upsert_migrated() {
  upsert "$1" "$2" "$3"
  # Upstream's first upgrade overwrites new keys with any legacy values.
  if grep -qF "$4=" "$CONF"; then
    upsert Preferences "$4" "$3"
  fi
}

upsert_webui() {
  upsert_migrated WebUI "$1" "$2" "WebUI\\$1"
}

# The Host port is StartOS's external one, never the container's own.
upsert_webui HostHeaderValidation false
upsert_webui CSRFProtection true
upsert_webui SecureCookie true
upsert_webui LocalHostAuth true
upsert_webui AuthSubnetWhitelistEnabled false
upsert_webui ReverseProxySupportEnabled true
upsert_webui TrustedReverseProxiesList "$QBT_PROXY_IP"
upsert_webui Username admin

upsert_migrated BitTorrent 'Session\Port' "$QBT_PEER_PORT" 'Connection\PortRangeMin'
upsert_migrated BitTorrent 'Session\UseRandomPort' false 'General\UseRandomPort'
upsert BitTorrent 'Session\AnnouncePort' "$QBT_ANNOUNCE_PORT"
upsert_migrated Network PortForwardingEnabled false 'Connection\UPnP'

SAVE_INI="$(QBT_RAW_VALUE="$SAVE/" python3 /assets/scripts/qsettings.py)"
TEMP_INI="$(QBT_RAW_VALUE="$TEMP/" python3 /assets/scripts/qsettings.py)"
upsert BitTorrent 'Session\DefaultSavePath' "$SAVE_INI"
# Restore the native enabled setting when local staging ends.
TEMP_MANAGED=/config/.incomplete-on-local
TEMP_ENABLED_KEY='Session\TempPathEnabled'
if [ -n "$QBT_TEMP_PATH" ]; then
  if [ ! -f "$TEMP_MANAGED" ]; then
    previous="$(QBT_K="$TEMP_ENABLED_KEY" awk '
      BEGIN{ prefix=ENVIRON["QBT_K"] "=" }
      /^\[/{ ins=($0=="[BitTorrent]") }
      ins && index($0,prefix)==1{ value=substr($0,length(prefix)+1) }
      END{ print value }
    ' "$CONF")"
    printf '%s\n' "${previous:-false}" > "$TEMP_MANAGED.tmp"
    mv "$TEMP_MANAGED.tmp" "$TEMP_MANAGED"
  fi
  upsert BitTorrent "$TEMP_ENABLED_KEY" true
elif [ -f "$TEMP_MANAGED" ]; then
  previous="$(head -n 1 "$TEMP_MANAGED")"
  upsert BitTorrent "$TEMP_ENABLED_KEY" "${previous:-false}"
  rm -f "$TEMP_MANAGED"
fi
upsert BitTorrent 'Session\TempPath' "$TEMP_INI"

if [ -n "$QBT_PW_HASH" ]; then
  upsert_webui Password_PBKDF2 "\"$QBT_PW_HASH\""
fi

if [ -n "$QBT_API_KEY" ]; then
  upsert_webui APIKey "$QBT_API_KEY"
fi

# Clear qBittorrent's stale single-instance guard. qbittorrent-nox writes a Qt
# QLockFile (/config/qBittorrent/lockfile) plus an ipc-socket to enforce one
# instance per profile, and removes them on a CLEAN exit. When StartOS stops
# the service it SIGKILLs the container, so they survive. On the next boot the
# container's PID namespace resets and qbittorrent-nox reclaims the very same
# low PID the stale lock recorded, so QLockFile's "is the owner still alive?"
# check sees a live process and concludes another instance is running — every
# new instance then quits immediately (exit 0) before binding the Web UI port.
# The result is a silent crash loop: the health check reports "web interface is
# not ready" forever while qbittorrent-nox restarts ~once a second.
#
# StartOS already guarantees a single instance per subcontainer, and no
# qBittorrent is running yet at this point in boot, so any lock present here is
# by definition stale. Drop both artifacts; qBittorrent recreates them.
rm -f /config/qBittorrent/lockfile /config/qBittorrent/ipc-socket

# Surface qBittorrent's runtime log in `start-cli package logs`. qbittorrent-nox
# logs only to /config/qBittorrent/logs/qbittorrent.log, never to stdout, so
# after the image's init banner the container's stdout goes silent and StartOS
# can't show qBittorrent's own diagnostics. Tail the file to stdout in the
# background before handing off: -F follows across qBittorrent's log rotation
# and retries until the file first appears; -n 0 starts at the end so we don't
# replay the whole history on every restart. The tail is reparented to s6
# (PID 1) across the exec below and keeps streaming for the life of the boot.
mkdir -p /config/qBittorrent/logs
tail -n 0 -F /config/qBittorrent/logs/qbittorrent.log &

exec /init
