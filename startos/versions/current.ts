import { VersionInfo, IMPOSSIBLE } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '5.3.2:0',
  releaseNotes: {
    en_US:
      'Updated qBittorrent to 5.3.2. The web UI no longer drops the connection while a slow request is still being processed, and it opens on Transfers when the tab you last used is hidden. Full notes: https://github.com/qbittorrent/qBittorrent/blob/release-5.3.2/Changelog',
    es_ES:
      'qBittorrent actualizado a 5.3.2. La interfaz web ya no corta la conexión mientras se procesa una solicitud lenta, y se abre en Transferencias cuando la última pestaña utilizada está oculta. Notas completas: https://github.com/qbittorrent/qBittorrent/blob/release-5.3.2/Changelog',
    de_DE:
      'qBittorrent auf 5.3.2 aktualisiert. Die Weboberfläche trennt die Verbindung nicht mehr, während eine langsame Anfrage noch verarbeitet wird, und öffnet sich bei den Übertragungen, wenn der zuletzt verwendete Tab ausgeblendet ist. Vollständige Hinweise: https://github.com/qbittorrent/qBittorrent/blob/release-5.3.2/Changelog',
    pl_PL:
      'Zaktualizowano qBittorrent do 5.3.2. Interfejs WWW nie zrywa już połączenia w trakcie przetwarzania wolnego żądania i otwiera się na karcie transferów, gdy ostatnio używana karta jest ukryta. Pełne informacje: https://github.com/qbittorrent/qBittorrent/blob/release-5.3.2/Changelog',
    fr_FR:
      'Mise à jour de qBittorrent vers 5.3.2. L’interface web ne coupe plus la connexion pendant le traitement d’une requête lente, et s’ouvre sur les transferts lorsque le dernier onglet utilisé est masqué. Notes complètes : https://github.com/qbittorrent/qBittorrent/blob/release-5.3.2/Changelog',
  },
  migrations: { up: async () => {}, down: IMPOSSIBLE },
})
