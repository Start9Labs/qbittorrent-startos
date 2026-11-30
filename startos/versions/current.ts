import { VersionInfo, IMPOSSIBLE } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '5.3.1:1',
  releaseNotes: {
    en_US:
      'qBittorrent can now use StartOS shared volumes. Every volume you give it access to appears inside qBittorrent under /mnt/volumes, by name, and Set Download Location can make one the place downloads are saved. If you rename a volume in StartOS, the save paths of your existing torrents follow it. Requires StartOS 0.4.3 or later.',
    es_ES:
      'qBittorrent ahora puede usar los volúmenes compartidos de StartOS. Cada volumen al que le dé acceso aparece dentro de qBittorrent en /mnt/volumes, con su nombre, y Establecer ubicación de descargas puede convertir uno en el lugar donde se guardan las descargas. Si cambia el nombre de un volumen en StartOS, las rutas de guardado de sus torrents existentes lo siguen. Requiere StartOS 0.4.3 o posterior.',
    de_DE:
      'qBittorrent kann jetzt geteilte StartOS-Volumes nutzen. Jedes Volume, auf das Sie ihm Zugriff geben, erscheint in qBittorrent unter /mnt/volumes mit seinem Namen, und Download-Speicherort festlegen kann eines zum Speicherort für Downloads machen. Wenn Sie ein Volume in StartOS umbenennen, folgen ihm die Speicherpfade Ihrer vorhandenen Torrents. Erfordert StartOS 0.4.3 oder neuer.',
    pl_PL:
      'qBittorrent może teraz korzystać z woluminów współdzielonych StartOS. Każdy wolumin, do którego przyznasz mu dostęp, pojawia się w qBittorrent w /mnt/volumes pod swoją nazwą, a akcja Ustaw lokalizację pobierania może uczynić jeden z nich miejscem zapisu pobrań. Jeśli zmienisz nazwę woluminu w StartOS, ścieżki zapisu istniejących torrentów podążą za nią. Wymaga StartOS 0.4.3 lub nowszego.',
    fr_FR:
      'qBittorrent peut désormais utiliser les volumes partagés de StartOS. Chaque volume auquel vous lui donnez accès apparaît dans qBittorrent sous /mnt/volumes, sous son nom, et Définir l’emplacement de téléchargement peut en faire l’endroit où les téléchargements sont enregistrés. Si vous renommez un volume dans StartOS, les chemins d’enregistrement de vos torrents existants le suivent. Nécessite StartOS 0.4.3 ou ultérieur.',
  },
  migrations: { up: async () => {}, down: IMPOSSIBLE },
})
