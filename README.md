<p align="center"><img src="icon.png" alt="ScanFirma" width="128"></p>

# ScanFirma

Scanner di documenti e firma PDF, **offline** e senza server: tutto resta sul dispositivo.
Si usa come PWA nel browser e come app Android (una WebView che contiene la stessa PWA).

**Versione attuale: 1.0.15** · la versione appare in *Impostazioni* (nell'app Android anche il numero di build).

## Funzioni
- **Scansione:** fotocamera o foto dalla galleria, rilevamento automatico dei bordi (OpenCV, anche con luce scarsa o irregolare, con suggerimento torcia), correzione della prospettiva, filtri, esportazione in PDF, JPEG o PNG.
- **Velocita':** le modifiche (filtri, luminosita', inclinazione, ritaglio) si vedono subito su un'anteprima ridotta; l'immagine a piena risoluzione si prepara in background e all'esportazione. *Impostazioni > Qualita' scansioni*: standard (veloce, pagina fino a 2480 px) o alta (3508 px).
- **Pagine:** sposta avanti o indietro, duplica, ruota, elimina; **correzione dell'inclinazione** manuale o automatica (Regola > Inclinazione > Auto).
- **Firma:** disegnata, scritta o da immagine PNG (sfondo trasparente o rimosso in automatico), testo, nome, data, croce e spunta. Dalla scansione il pulsante *Firma* apre direttamente l'editor; si possono firmare anche PDF e foto importati.
- **Testi salvati:** codice fiscale, data di nascita, indirizzo... con categorie, ricerca e riordino, da inserire nel documento con un tocco.
- **Lista documenti:** ricerca, ordinamento (recenti, nome, stato), **tocco prolungato per duplicare**, rinomina, condivisione del PDF firmato, cronologia.
- **Editor:** zoom con i pulsanti +/- e con il pizzico (pinch-to-zoom), annulla/ripeti.
- **Backup:** *Impostazioni > Esporta backup* salva firme, testi e preferenze in un file `.json`; *Importa backup* li ripristina e li unisce a quelli esistenti.
- **Avviso Android:** al primo avvio e dopo ogni aggiornamento l'app mostra l'avviso di [FreeDroidWarn](https://github.com/woheller69/FreeDroidWarn) (Apache 2.0) sulle restrizioni di Google alle app installate fuori dal Play Store.
- **Aggiornamenti (app Android):** controllo delle nuove release su GitHub, automatico una volta al giorno o a richiesta da *Impostazioni*. Funziona se le release sono leggibili pubblicamente.

I dati (documenti, firme, testi) restano nel browser o nell'app: cancellare i dati del browser li elimina, quindi usa il backup.

## Su Windows (e sul computer in generale)
La PWA si installa da Edge o Chrome (icona di installazione nella barra degli indirizzi, oppure *Menu > App > Installa questo sito come app*), serve l'HTTPS.
Sul computer la **fotocamera e' disattivata di default**: si importano immagini e PDF esistenti (pulsante *Importa* o trascinandoli nella finestra) e si firma come sul telefono.

### EXE portatile per Windows
In alternativa alla PWA c'e' un unico `.exe` portatile (Electron, circa 90 MB), senza installazione e utilizzabile offline.
Si scarica da *Actions > Windows EXE portatile* (artifact `scanfirma-windows-portatile`) o dalla pagina della release, insieme all'APK.
**Documenti, scansioni, firme, testi e impostazioni stanno in un solo file, `Scanfirma.dat`, accanto all'`.exe`**: per portarli con te copia i due file (ad esempio su una chiavetta), dopo aver chiuso il programma. Dopo una modifica il file viene riscritto quando smetti di usare il programma per qualche secondo o passi ad un'altra finestra (comunque entro un minuto), e sempre alla chiusura, passando da `Scanfirma.dat.tmp`, così un'interruzione non lo rovina. Mentre il programma è aperto (o dopo un arresto anomalo, fino al riavvio) una copia di lavoro sta nella cartella temporanea del PC; chiudendolo viene svuotata. Chi ha la vecchia cartella `ScanfirmaData` trova i dati importati al primo avvio: la cartella non viene toccata e si può eliminare dopo aver controllato.
Se la cartella non e' scrivibile (ad esempio una chiavetta protetta) i dati vanno in `%APPDATA%\Scanfirma` e l'app lo segnala.
L'`.exe` non e' firmato digitalmente: al primo avvio Windows SmartScreen mostra "Windows ha protetto il PC": *Ulteriori informazioni > Esegui comunque*.
L'aggiornamento e' manuale: sostituisci l'`.exe` con quello nuovo e tieni la cartella dei dati.

Si puo' cambiare da *Impostazioni > Fotocamera* (anche al contrario, per disattivarla su un telefono).

## Struttura
| Cartella | Contenuto |
|---|---|
| `web/` | La PWA (HTML, JS, CSS, OpenCV, pdf.js, pdf-lib). Unica copia dei sorgenti web. |
| `app/` | App Android (Kotlin): carica `web/` da `https://appassets.androidplatform.net/assets/`. |
| `electron/` | App desktop per Windows (Electron): finestra, dati accanto all'exe, build portatile. |
| `tests/` | Test end-to-end (Playwright + Chromium). |
| `tools/` | Script di utilita', ad esempio per creare la chiave di release. |
| `.github/workflows/` | Build APK, release firmata, deploy FTP, test, build di OpenCV compatto. |

## Workflow GitHub Actions
| Workflow | Quando | Cosa fa |
|---|---|---|
| `tests.yml` | push e pull request su `web/` o `tests/` | controlla la sintassi e lancia i test end-to-end |
| `android-debug.yml` | push | compila l'APK di debug (`ScanFirma_[versione]_debug.apk`), firmato con una chiave fissa del repository |
| `android-release.yml` | tag `v*.*.*` o avvio manuale | crea la release con l'APK firmato con la tua chiave e l'`.exe` portatile |
| `deploy-ftp.yml` | push su `main` che modifica `web/` | carica la PWA sul tuo hosting via FTP |
| `windows-exe.yml` | dentro la release o avvio manuale | compila l'`.exe` portatile per Windows |
| `build-opencv-mini.yml` | solo avvio manuale | compila un `opencv.js` leggero (core + imgproc) |

## PWA
Servi la cartella `web/` da un hosting **HTTPS**: senza HTTPS il browser blocca la fotocamera e il funzionamento offline.
Per provarla in locale: `cd web && python3 -m http.server 8000` e apri `http://localhost:8000`.

### Pubblicazione automatica via FTP
Il workflow `deploy-ftp.yml` carica solo i file cambiati e aggiorna da solo la versione della cache offline.
Secret da creare in *Settings > Secrets and variables > Actions*:

| Secret | Valore |
|---|---|
| `FTP_HOST` | indirizzo del server, es. `ftp.tuosito.it` |
| `FTP_USER` | utente FTP |
| `FTP_PASS` | password FTP |
| `FTP_REMOTE_DIR` | cartella di destinazione terminata da `/`, es. `/public_html/scanfirma/` (se omesso: radice dell'account FTP) |

Senza i secret il workflow salta il deploy. L'FTP semplice non cifra la password: se l'hosting supporta FTPS, cambia `protocol: ftp` in `protocol: ftps`.
Alcuni hosting (AlterVista) bloccano l'FTP per Paese: autorizza gli Stati Uniti nel pannello di controllo.

## App Android
Apri la cartella in Android Studio e usa *Build > Build APK(s)*, oppure da terminale `./gradlew assembleDebug`.
Richiede Android 10 (API 29) o superiore.

**Versione:** `versionName` viene dal tag (`v1.0.6` > `1.0.6`), `versionCode` dal numero di esecuzione del workflow. Senza tag vale `1.0.15`.

### Release firmata
1. Crea la chiave sul tuo computer: `bash tools/crea-chiave-release.sh` (serve `keytool`, incluso in Android Studio). Lo script ti guida e prepara i valori per i secret.
2. In *Settings > Secrets and variables > Actions* crea:

   | Secret | Valore |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | contenuto del file `.jks` in base64 (lo prepara lo script) |
   | `ANDROID_KEYSTORE_PASSWORD` | password dell'archivio |
   | `ANDROID_KEY_ALIAS` | alias (es. `scanfirma`) |
   | `ANDROID_KEY_PASSWORD` | password della chiave |

3. Pubblica un tag: `git tag v1.0.6 && git push origin v1.0.6`. L'APK firmato e l'`.exe` vengono allegati alla release.

Conserva il file `.jks` e le password: servono per **tutti** gli aggiornamenti, e se li perdi non potrai piu' aggiornare l'app installata.
Un APK di release non si installa sopra uno di debug (chiavi diverse): al primo passaggio serve disinstallare, quindi esporta prima il backup.

## Test
```
cd tests
npm install
npx playwright install chromium
npm test
```
I test avviano un piccolo server locale su `web/` e provano scansione, inclinazione, pagine, firma e PDF, import PDF, ordinamento, tocco prolungato, testi salvati e backup.

## Nota su OpenCV
`web/vendor/opencv.js` e' la build con WebAssembly incorporato (circa 10 MB), con `/dev/stdin|stdout|stderr` corretti.
Per una versione piu' leggera (solo `core` + `imgproc`, quanto serve a Scanfirma) lancia il workflow **Build OpenCV.js compatto** da Actions:
l'artifact `opencv-mini` sostituisce `web/vendor/opencv.js`, oppure spunta "commit" per salvarlo direttamente nel repository.
