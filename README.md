<p align="center"><img src="icon.png" alt="ScanFirma" width="128"></p>

# ScanFirma

Scanner di documenti e firma PDF, **offline** e senza server: tutto resta sul dispositivo.
Disponibile come PWA e come app Android (WebView con la PWA dentro).

## Funzioni
- **Scansione:** fotocamera, rilevamento automatico dei bordi (OpenCV), prospettiva, filtri, PDF/JPEG/PNG.
- **Firma:** firma disegnata, scritta o da immagine PNG (sfondo trasparente o rimosso in automatico),
  sigla, testo, nome, data, croce/spunta, **testi salvati** (codice fiscale, data di nascita...).
- **Pagine:** sposta avanti/indietro, duplica, elimina; **correzione dell'inclinazione** manuale o automatica (Regola → Inclinazione → Auto).
- **Testi salvati** con categorie, ricerca e riordino.
- **Backup:** Impostazioni → Esporta/Importa backup (firme, testi, preferenze) in un file `.json`.
- Dalla scansione il pulsante **Firma** apre direttamente l'editor.

## Struttura
| Cartella | Contenuto |
|---|---|
| `web/` | La PWA (HTML/JS/CSS, OpenCV, pdf.js, pdf-lib). Unica copia dei sorgenti web. |
| `app/` | App Android (Kotlin): carica `web/` da `https://appassets.androidplatform.net/assets/`. |
| `.github/workflows/` | Build dell'APK firmato e pubblicazione della release. |

## PWA
Servi la cartella `web/` da un hosting HTTPS (anche statico). Per provarla in locale:
`cd web && python3 -m http.server 8000` e apri `http://localhost:8000`.

### Pubblicazione automatica via FTP
Il workflow `deploy-ftp.yml` carica `web/` sul tuo hosting a ogni push su `main` che modifica `web/` (o da Actions > *Deploy PWA via FTP* > Run workflow).
Carica solo i file cambiati e aggiorna da solo la versione della cache offline. Secret da creare in *Settings > Secrets and variables > Actions*:

| Secret | Valore |
|---|---|
| `FTP_HOST` | indirizzo del server, es. `ftp.tuosito.it` |
| `FTP_USER` | utente FTP |
| `FTP_PASS` | password FTP |
| `FTP_REMOTE_DIR` | cartella di destinazione terminata da `/`, es. `/public_html/scanfirma/` (se omesso: radice dell'account FTP) |

Senza i secret il workflow salta il deploy senza errori. Il protocollo FTP semplice non cifra la password: se l'hosting supporta FTPS, cambia `protocol: ftp` in `protocol: ftps`.

## App Android
Apri la cartella in Android Studio e usa *Build > Build APK(s)* (debug), oppure da terminale `./gradlew assembleDebug`.
Richiede Android 10 (API 29) o superiore.

### Release firmata con GitHub Actions
Crea una chiave: `keytool -genkeypair -v -keystore release.jks -alias scanfirma -keyalg RSA -keysize 2048 -validity 10000`
e salva in *Settings > Secrets and variables > Actions*:

| Secret | Valore |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | password dell'archivio |
| `ANDROID_KEY_ALIAS` | alias (es. `scanfirma`) |
| `ANDROID_KEY_PASSWORD` | password della chiave |

Poi pubblica un tag `v1.0.0` (o avvia il workflow a mano): l'APK firmato viene allegato alla release.
Conserva la chiave: serve per tutti gli aggiornamenti.

## Nota su OpenCV
`web/vendor/opencv.js` e' la build con WebAssembly incorporato (circa 10 MB), con `/dev/stdin|stdout|stderr` corretti.

Per una versione piu' leggera (solo `core` + `imgproc`, quanto serve a Scanfirma) lancia il workflow
**Build OpenCV.js compatto** da Actions: l'artifact `opencv-mini` sostituisce `web/vendor/opencv.js`
(oppure spunta "commit" per salvarlo direttamente nel repository).
