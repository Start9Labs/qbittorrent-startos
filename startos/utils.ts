import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { i18n } from './i18n'
import type { storeJson } from './fileModels/store.json'

// Shared constants for the qBittorrent package
export const uiPort = 8080
export const uiHostId = 'ui-multi'
export const peerHostId = 'peer-multi'
export const peerPort = 6881

// Where NextExplorer's or FileBrowser Quantum's data volume is mounted when it is the download target.
export const nextexplorerMountpoint = '/mnt/nextexplorer'
export const filebrowserMountpoint = '/mnt/filebrowser'

// Every granted shared volume is mounted here under its name. The *arr
// packages, NZBGet and Jellyfin use the same path, which is what lets one of
// them open a file by the path another recorded.
export const sharedVolumePath = (name: string) => `/mnt/volumes/${name}`

/**
 * Volumes whose name changed since qBittorrent last ran with them, as old path
 * to new path. Compared by id, so two volumes swapping names is two renames.
 */
export function renamedVolumePaths(
  known: Record<string, string>,
  grants: { id: string; name: string }[],
): Record<string, string> {
  return Object.fromEntries(
    grants
      .filter(({ id, name }) => known[id] !== undefined && known[id] !== name)
      .map(({ id, name }) => [
        sharedVolumePath(known[id]),
        sharedVolumePath(name),
      ]),
  )
}

export function resolveSharedDownloadPath(
  store: Pick<
    ReturnType<typeof storeJson.validate>,
    'downloadTarget' | 'nextexplorerSubpath' | 'filebrowserSubpath'
  > | null,
): string | null {
  if (store?.downloadTarget === 'nextexplorer') {
    const subfolder =
      (store.nextexplorerSubpath ?? 'Files/qbittorrent').replace(
        /^\/+|\/+$/g,
        '',
      ) || 'Files/qbittorrent'
    return `${nextexplorerMountpoint}/${subfolder}`
  }
  if (store?.downloadTarget === 'filebrowser') {
    const subfolder =
      (store.filebrowserSubpath ?? 'qbittorrent').replace(/^\/+|\/+$/g, '') ||
      'qbittorrent'
    return `${filebrowserMountpoint}/${subfolder}`
  }
  return null
}

/** The shared volume downloads go to, or null when the target is anything else. */
export function resolveSharedVolumeTarget(
  store: Pick<
    ReturnType<typeof storeJson.validate>,
    'downloadTarget' | 'sharedVolumeId' | 'sharedVolumeSubpath'
  > | null,
): { id: string; subpath: string } | null {
  if (store?.downloadTarget !== 'volume' || !store.sharedVolumeId) return null
  return {
    id: store.sharedVolumeId,
    subpath:
      (store.sharedVolumeSubpath ?? 'qbittorrent').replace(/^\/+|\/+$/g, '') ||
      'qbittorrent',
  }
}

export const subfolderPattern = {
  regex: '(?!/)(?!(?:.*/)?\\.\\.(?:/.*)?$).+',
  description: i18n('Cannot start with a slash or contain a .. folder'),
}

/**
 * Compute the value qBittorrent stores in `WebUI\Password_PBKDF2`.
 *
 * qBittorrent 4.2+ stores the Web UI password as PBKDF2-HMAC-SHA512 with a
 * 16-byte random salt, 100 000 iterations, and a 64-byte derived key, framed
 * as `@ByteArray(<base64 salt>:<base64 key>)`. This is NOT a bare hash — a
 * plain SHA-256 written to `WebUI\Password` is silently ignored. Format and
 * round-trip login verified against linuxserver/qbittorrent:5.2.1.
 */
export function qbPasswordPbkdf2(password: string): string {
  const salt = randomBytes(16)
  const key = pbkdf2Sync(password, salt, 100_000, 64, 'sha512')
  return `@ByteArray(${salt.toString('base64')}:${key.toString('base64')})`
}
