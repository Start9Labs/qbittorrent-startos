import { FileHelper, z } from '@start9labs/start-sdk'
import { sdk } from '../sdk'

// Store only the PBKDF2 hash — never plaintext.
// The hash is used reactively so the service restarts when it changes
// (i.e. when the user runs "Set Admin Password").
const shape = z.looseObject({
  adminPasswordHash: z.string().optional().catch(undefined),
  apiKey: z.string().optional().catch(undefined),
  // Where completed downloads are saved. 'local' keeps them on this service's
  // own `main` volume (/downloads); 'filebrowser' writes them into FileBrowser
  // Quantum's data volume so the files are browsable there. Set via the "Set
  // Download Location" action; read reactively in main.ts + dependencies.ts so
  // changing it restarts the service and re-mounts. FileBrowser Quantum runs as
  // uid 1000, same as qBittorrent's PUID, so the files are readable as-is.
  downloadTarget: z
    .enum(['local', 'nextexplorer', 'filebrowser', 'volume'])
    .catch('local'),
  // Subfolder inside NextExplorer's volume, starting with the drive name.
  nextexplorerSubpath: z.string().catch('Files/qbittorrent'),
  // Subfolder inside FileBrowser Quantum's volume to save into (ignored when local).
  filebrowserSubpath: z.string().catch('qbittorrent'),
  // The shared volume downloads are saved to, by its stable id — a volume's
  // name can be edited — and the subfolder inside it.
  sharedVolumeId: z.string().optional().catch(undefined),
  sharedVolumeSubpath: z.string().catch('qbittorrent'),
  // With a shared volume as the target: keep unfinished downloads on the
  // `main` volume and move each one to the shared volume when it completes.
  incompleteOnLocal: z.boolean().catch(false),
  // Names synchronized into qBittorrent's recorded paths, including offline grants.
  sharedVolumeNames: z.record(z.string(), z.string()).catch({}),
})

export const storeJson = FileHelper.json(
  { base: sdk.volumes.main, subpath: './store.json' },
  shape,
)
