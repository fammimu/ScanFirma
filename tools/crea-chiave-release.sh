#!/usr/bin/env bash
# Crea la chiave di firma per gli APK di release di Scanfirma e prepara i valori da incollare
# in GitHub > Settings > Secrets and variables > Actions. Richiede Java (keytool): quello di Android Studio va bene.
# Uso:  bash tools/crea-chiave-release.sh
set -euo pipefail

command -v keytool >/dev/null || { echo "keytool non trovato: installa un JDK (o usa quello di Android Studio, cartella jbr/bin)."; exit 1; }
OUT="${1:-scanfirma-release.jks}"
[ -e "$OUT" ] && { echo "$OUT esiste gia': non lo sovrascrivo."; exit 1; }

read -rp  "Alias della chiave [scanfirma]: " ALIAS; ALIAS="${ALIAS:-scanfirma}"
read -rsp "Password (almeno 8 caratteri, la stessa per archivio e chiave): " PASS; echo
read -rsp "Ripeti la password: " PASS2; echo
[ "$PASS" = "$PASS2" ] && [ "${#PASS}" -ge 8 ] || { echo "Password diverse o troppo corte."; exit 1; }
read -rp  "Nome e cognome (per il certificato): " CN

keytool -genkeypair -v -keystore "$OUT" -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 10950 \
  -storepass "$PASS" -keypass "$PASS" -dname "CN=${CN:-Scanfirma}"

B64=$(base64 -w0 "$OUT" 2>/dev/null || base64 "$OUT" | tr -d '\n')
cat <<MSG

Fatto. File creato: $OUT

1) CONSERVA $OUT e la password in un posto sicuro (gestore di password, copia offline).
   Se li perdi non potrai piu' aggiornare l'app gia' installata. NON metterli nel repository.
2) In GitHub crea questi 4 secret (Settings > Secrets and variables > Actions > New repository secret):
     ANDROID_KEYSTORE_PASSWORD = la password scelta
     ANDROID_KEY_PASSWORD      = la stessa password
     ANDROID_KEY_ALIAS         = $ALIAS
     ANDROID_KEYSTORE_BASE64   = il contenuto salvato nel file  $OUT.base64.txt
MSG
printf '%s' "$B64" > "$OUT.base64.txt"
echo
echo "3) Poi pubblica una release:  git tag v1.0.2 && git push origin v1.0.2   (oppure Actions > Android Release APK > Run workflow)"
echo "4) Finito, cancella $OUT.base64.txt dal computer (resta il file $OUT)."
