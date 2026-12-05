# qBittorrent Instructions

## Documentation

- [qBittorrent Wiki](https://github.com/qbittorrent/qBittorrent/wiki) — official upstream documentation covering the Web UI, configuration options, and features.

## Getting Started

1. **Install the package** and start the service.
2. **Set your admin password**:
   - A critical task will prompt you to run the **"Set Admin Password"** action.
   - Click the action to generate a random password and display your credentials.
   - The username is always `admin`.
3. **Log in to the web UI**:
   - Access the interface via the StartOS link.
   - Username: `admin`
   - Password: the value shown by the action.
4. **Rotate your password** anytime by running **"Reset Admin Password"** (the action is renamed from "Set Admin Password" once a password has been set). StartOS asks you to confirm first, since the old password stops working.

## Configuring Downloads

By default, downloads are saved on qBittorrent's own storage at `/downloads` (incomplete files go to `/downloads/incomplete/`), and are included in backups.

### Saving downloads on a shared volume

A shared volume is a folder StartOS manages outside any one service — on your server's drive, an external drive, or a network share — so that several services, and other devices, can use the same files. Saving downloads there keeps them out of qBittorrent's own storage and lets anything else you give access to the volume use them.

1. In StartOS, open **System → Shared Volumes** and create a volume, or pick one you already have.
2. Give qBittorrent **Read/write** access to it, either there or on this service's **Shared Volumes** tab.
3. Run the **"Set Download Location"** action, choose **Shared volume**, pick the volume by its mount path, and optionally change the subfolder (default `qbittorrent`). Choose a subfolder that does not pass through a symbolic link.

Inside qBittorrent the volume is the folder `/mnt/volumes/<volume name>`, so downloads land in `/mnt/volumes/<volume name>/qbittorrent`. Every volume you give qBittorrent access to appears under `/mnt/volumes` this way, and you can save an individual torrent or a category to any of them.

Things to know:

- **qBittorrent stops if it loses the volume.** If you remove its access, change it to read-only, or the volume goes offline — an unplugged drive, a network share that is down — qBittorrent does not run, and the **Download Location** health check says why. It starts again by itself once the volume is back with read/write access. To use a different place instead, run **"Set Download Location"**.
- **Renaming a volume in StartOS renames its folder**, and qBittorrent updates your torrents, categories and watched folders to the new path when it restarts.
- **Removing access makes those torrents unavailable**, even if another volume takes the old name. Giving qBittorrent access to the same volume again restores the paths. If you use qBittorrent's experimental SQLite resume storage, update the torrent locations yourself instead.
- **Giving, changing, renaming or removing access restarts qBittorrent**, which takes a few seconds.
- **If another volume you gave it is offline**, qBittorrent keeps running, the **Shared Volumes** health check names what is missing, and torrents saved there show missing files until it is back.
- **For an external drive, consider "Keep Unfinished Downloads on Local Storage"**, a switch in the same action. A torrent arrives in scattered pieces, which leaves the file fragmented on the drive it is written to; slow and shingled (SMR) drives handle that badly. With the switch on, qBittorrent downloads onto its own storage and moves each download to the volume when it completes, so the drive receives the finished file in one pass. Your server's internal storage needs room for everything still downloading. It does nothing useful for a volume that is itself on the server's internal storage.
- **Back the volume up separately.** A backup of qBittorrent does not include downloads on a shared volume; select the volume itself when you create a StartOS backup.

### Saving downloads into NextExplorer or FileBrowser Quantum

If you also run **NextExplorer** (recommended) or **FileBrowser Quantum**, you can have qBittorrent save downloads straight into it, so you can browse, open, and download the finished files from there:

1. Install and start **NextExplorer** or **FileBrowser Quantum** first.
2. Run the **"Set Download Location"** action on qBittorrent.
3. Choose the service and (optionally) change the subfolder. For NextExplorer the subfolder starts with one of its locations (default `Files/qbittorrent`); for FileBrowser Quantum it is relative to the storage root (default `qbittorrent`). A subfolder can't start with `/` or contain a `..` folder.
4. qBittorrent now saves there. The folder appears in that service automatically, and new downloads show up as they complete.

To go back, run the action again and choose **Local storage**.

Notes:

- Changing the location affects **new** downloads only — it does not move files you already downloaded.
- Other services on this server that import qBittorrent's downloads use the NextExplorer or FileBrowser Quantum folder selected here; they cannot reach downloads kept in local storage. For downloads on a shared volume, give that service access to the same volume: it sees the files at the same `/mnt/volumes/<volume name>` path.
- Inside qBittorrent's own **Tools > Options > Directories**, the save path is managed for you; keep downloads under the active location (`/downloads`, a shared volume under `/mnt/volumes`, `/mnt/nextexplorer` or `/mnt/filebrowser`, whichever is selected). Paths outside the mounted locations are not stored and will be lost on restart.
- You can still add custom download folders and automatic file management within the active location.

## Adding Torrents

- Drag and drop `.torrent` files in the web UI
- Use the "Add Torrent" button to paste a magnet link or upload a file
- Right-click on a torrent to set priority, speed limits, and ratios

To download a completed file to your browser, select its torrent, open the **Content** tab, and right-click a single completed file, then choose **Download**. This also works with local storage, without another file server installed.

## Bandwidth Management

- Go to **Tools > Options > Speed** to set global speed limits
- Right-click on individual torrents to set per-torrent limits
- Use **Options > Scheduler** to set automated schedules

## Peer Address and Connectivity

BitTorrent peers find each other by **IP address and port**, not by hostname — there is no "address" for qBittorrent to advertise. The public address other peers see you at is whatever your **outbound gateway** presents to the Internet:

- The gateway is set under **System > Gateways** (the default for all services), or per-service under this service's **Actions > Set Outbound Gateway**. If you route qBittorrent through an outbound VPN, peers and trackers see the VPN's IP instead of your home IP.
- The peer interface lets remote peers connect **in**. Check **Interfaces > BitTorrent Peers** for its assigned port (normally `6881`). qBittorrent advertises that port to trackers and DHT and restarts to follow assignment changes; leave its listen and announce port settings managed by StartOS. Peer exchange (PEX) can still distribute the wrong port when the assignment differs from 6881. Your chosen gateway must accept inbound connections and the port must be reachable: on a home router, forward the assigned port to the same port on your StartOS server. Commercial/outbound-only VPNs (and ISPs using CGNAT) cannot accept inbound peers — use a StartTunnel gateway if you need inbound peering through a tunnel. UPnP/NAT-PMP is disabled.
- Without inbound reachability qBittorrent still works — it just can't receive unsolicited peer connections, which can reduce speeds and connectivity for some torrents.

## Important Notes

- **Downloads location**: Downloaded files are stored under `/downloads` on the `main` volume by default (included in backups), or on a shared volume or inside **NextExplorer** or **FileBrowser Quantum** if you select one via the "Set Download Location" action.
- **Credentials**: The admin password is generated via the "Set Admin Password" action (renamed "Reset Admin Password" after first use). Only qBittorrent's PBKDF2 hash is stored on disk — the plaintext is shown only once, in the action result. If you lose it, just run the action again to set a new one.
- **Web UI login settings are managed**: the password is always required, from every device, for the username `admin`. Changes to the username, authentication bypass, or cross-site request protection under **Tools > Options > Web UI** are undone the next time qBittorrent starts.
