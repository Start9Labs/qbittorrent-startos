import { manifest as filebrowserManifest } from 'filebrowser-quantum-startos/startos/manifest'
import { manifest as nextexplorerManifest } from 'nextexplorer-startos/startos/manifest'
import { i18n } from './i18n'
import { sdk } from './sdk'
import { storeJson } from './fileModels/store.json'
import {
  filebrowserMountpoint,
  nextexplorerMountpoint,
  peerHostId,
  peerPort,
  resolveSharedDownloadPath,
  renamedVolumePaths,
  resolveSharedVolumeTarget,
  sharedVolumePath,
  uiPort,
} from './utils'

const runtimeUser = { PUID: '1000', PGID: '1000' }

export const main = sdk.setupMain(async ({ effects }) => {
  console.info(i18n('Starting qBittorrent!'))

  // Read the password hash reactively, so changing it (via the "Set Admin
  // Password" action) restarts the service automatically. It is passed to the
  // configure script (assets/scripts/configure-webui.sh) via QBT_PW_HASH; that
  // script writes it — and the Web UI access settings — into qBittorrent.conf
  // from INSIDE the container, before qBittorrent starts. (Writing the config
  // from this host/service context fails: /config/qBittorrent is owned by the
  // container's PUID, which the service context can't write.)
  const passwordHash = await storeJson
    .read((s) => s.adminPasswordHash)
    .const(effects)
  const apiKey = await storeJson.read((s) => s.apiKey).const(effects)
  const announcePort = await sdk.host
    .getOwn(
      effects,
      peerHostId,
      (host) => host?.bindings[peerPort]?.net.assignedPort,
    )
    .const()
  if (announcePort == null) {
    throw new Error('The BitTorrent peer binding has no assigned port')
  }

  // Where downloads are saved (set via the "Set Download Location" action).
  // Read reactively so switching target restarts the service and re-mounts.
  const downloadTarget = await storeJson
    .read((s) => s.downloadTarget)
    .const(effects)
  const sharedDownloadPath = await storeJson
    .read(resolveSharedDownloadPath)
    .const(effects)
  const volumeTarget = await storeJson
    .read(resolveSharedVolumeTarget)
    .const(effects)

  const incompleteOnLocal = await storeJson
    .read((s) => s.incompleteOnLocal)
    .const(effects)

  let mounts = sdk.Mounts.of()
    // App config (qBittorrent.conf, categories, RSS, logs, …)
    .mountVolume({
      volume: sdk.volumes.main,
      subpath: 'config',
      mountpoint: '/config',
      readonly: false,
    })
    // Downloaded content + incomplete files. The image's default save
    // path is `/downloads/`; without this mount, downloads land on the
    // container's ephemeral filesystem and are lost on every restart.
    .mountVolume({
      volume: sdk.volumes.main,
      subpath: 'downloads',
      mountpoint: '/downloads',
      readonly: false,
    })
    // The configure-then-launch wrapper script.
    .mountAssets({
      subpath: null,
      mountpoint: '/assets',
      type: 'directory',
    })

  if (downloadTarget === 'nextexplorer') {
    mounts = mounts.mountDependency<typeof nextexplorerManifest>({
      dependencyId: 'nextexplorer',
      volumeId: 'data',
      subpath: null,
      mountpoint: nextexplorerMountpoint,
      readonly: false,
    })
  }
  if (downloadTarget === 'filebrowser') {
    mounts = mounts.mountDependency<typeof filebrowserManifest>({
      dependencyId: 'filebrowser',
      volumeId: 'data',
      subpath: null,
      mountpoint: filebrowserMountpoint,
      readonly: false,
    })
  }

  const subcontainer = sdk.SubContainer.of(
    effects,
    { imageId: 'qbittorrent' },
    mounts,
    'qbittorrent-sub',
  )

  // Every granted shared volume is mounted under its name, whatever the
  // download target, so a torrent can be saved to any of them. Granting,
  // revoking, renaming or changing one re-runs main.
  const grants = await sdk.getSharedVolumes(effects).const()
  const unavailable: typeof grants = []
  for (const volume of grants) {
    const outcome = await subcontainer.tryMountSharedVolume({
      id: volume.id,
      mountpoint: sharedVolumePath(volume.name),
      readonly: volume.readonly,
    })
    if (outcome.kind === 'unavailable') unavailable.push(volume)
  }

  // The volume chosen for downloads is the user's, and can be revoked, switched
  // to read-only or go offline. Without it qBittorrent has nowhere to save, so
  // it is not started at all rather than left to fail every torrent.
  const grant = grants.find((volume) => volume.id === volumeTarget?.id)
  if (downloadTarget === 'volume') {
    const problem = !grant
      ? i18n(
          'qBittorrent no longer has access to the shared volume chosen for downloads, so it is not running. Give it access again in StartOS, or run Set Download Location to choose another place.',
        )
      : grant.readonly
        ? i18n(
            'qBittorrent has read-only access to ${name}, so it is not running. Change the access to read/write in StartOS, or run Set Download Location to choose another place.',
            { name: grant.name },
          )
        : unavailable.includes(grant)
          ? i18n(
              '${name} is not available, so qBittorrent is not running. It starts once the volume is available again.',
              { name: grant.name },
            )
          : null
    if (problem) {
      return sdk.Daemons.of(effects).addHealthCheck('download-location', {
        ready: {
          display: i18n('Download Location'),
          gracePeriod: 0,
          trigger: async function* () {
            yield
          },
          fn: () => ({ result: 'failure', message: problem }),
        },
        requires: [],
      })
    }
  }

  // The save path handed to qBittorrent. Local downloads stay on this
  // service's own volume; shared-volume downloads go into a subfolder of the
  // chosen volume; FileBrowser Quantum downloads go into a subfolder of
  // FileBrowser Quantum's data volume, mounted read-write here. FileBrowser
  // Quantum serves that volume as uid 1000 — the same uid qBittorrent's PUID
  // drops to — so files qBittorrent writes are immediately readable and
  // browsable there.
  const savePath =
    grant && volumeTarget
      ? `${sharedVolumePath(grant.name)}/${volumeTarget.subpath}`
      : (sharedDownloadPath ?? '/downloads')

  const mounted = grants.filter((volume) => !unavailable.includes(volume))

  return sdk.Daemons.of(effects)
    .addOneshot('volume-paths', {
      subcontainer,
      exec: {
        // Finish the persisted rename batch before starting any torrent workload.
        fn: async (subcontainer) => {
          await subcontainer.execFail(
            [
              'python3',
              '/assets/scripts/prepare-dirs.py',
              runtimeUser.PUID,
              runtimeUser.PGID,
              '/config',
              '/config/qBittorrent',
            ],
            { user: 'root', timeout: null },
          )
          let known =
            (await storeJson.read((s) => s.sharedVolumeNames).once()) ?? {}
          const desired = Object.fromEntries(
            grants.map(({ id, name }) => [id, name]),
          )
          while (true) {
            const { stdout } = await subcontainer.execFail(
              [
                'python3',
                '/assets/scripts/rename-volume-paths.py',
                JSON.stringify({
                  known,
                  names: desired,
                  renames: renamedVolumePaths(known, desired),
                }),
              ],
              // Replay with the privileges of the profile and journal owner.
              {
                user: `${runtimeUser.PUID}:${runtimeUser.PGID}`,
                timeout: null,
              },
            )
            const result: {
              names: Record<string, string>
              done: boolean
              message: string
            } = JSON.parse(String(stdout))
            if (result.message) console.info(result.message)
            if (JSON.stringify(result.names) !== JSON.stringify(known)) {
              // Replaces the record: a merge would keep revoked volumes' names.
              await storeJson.update(effects, (store) =>
                store ? { ...store, sharedVolumeNames: result.names } : null,
              )
            }
            known = result.names
            if (result.done) break
          }
          return null
        },
      },
      requires: [],
    })
    .addDaemon('primary', {
      subcontainer,
      exec: {
        // Configure qBittorrent.conf in-container, then `exec /init` (the
        // image's s6-overlay entrypoint). runAsInit keeps s6 as PID 1.
        command: ['sh', '/assets/scripts/configure-webui.sh'],
        runAsInit: true,
        // linuxserver images drop privileges to PUID:PGID and set TZ;
        // WEBUI_PORT pins the WebUI port to match the interface + health check;
        // QBT_PW_HASH carries the admin password hash (empty until set);
        // QBT_API_KEY is the Web API key published to dependents;
        // QBT_PROXY_IP is the StartOS proxy, the only trusted X-Forwarded-* source;
        // QBT_SAVE_PATH is the resolved download directory inside the container;
        // QBT_TEMP_PATH, when set, is where unfinished downloads are kept instead.
        env: {
          ...runtimeUser,
          TZ: 'Etc/UTC',
          WEBUI_PORT: String(uiPort),
          QBT_PEER_PORT: String(peerPort),
          QBT_ANNOUNCE_PORT: String(announcePort),
          QBT_PROXY_IP: await sdk.getOsIp(effects),
          QBT_PW_HASH: passwordHash ?? '',
          QBT_API_KEY: apiKey ?? '',
          QBT_SAVE_PATH: savePath,
          QBT_TEMP_PATH:
            grant && volumeTarget && incompleteOnLocal
              ? '/downloads/incomplete'
              : '',
        },
      },
      ready: {
        display: i18n('Web Interface'),
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, uiPort, {
            successMessage: i18n('The web interface is ready'),
            errorMessage: i18n('The web interface is not ready'),
          }),
      },
      requires: ['volume-paths'],
    })
    .addHealthCheck('shared-volumes', () =>
      grants.length
        ? {
            ready: {
              display: i18n('Shared Volumes'),
              // Decided when the volumes were mounted, so check once.
              gracePeriod: 0,
              trigger: async function* () {
                yield
              },
              fn: () =>
                unavailable.length
                  ? {
                      result: 'failure' as const,
                      message: i18n('Not available: ${names}', {
                        names: unavailable.map((v) => v.name).join(', '),
                      }),
                    }
                  : {
                      result: 'success' as const,
                      message: i18n('Available under /mnt/volumes: ${names}', {
                        names: mounted.map((v) => v.name).join(', '),
                      }),
                    },
            },
            requires: [],
          }
        : null,
    )
})
