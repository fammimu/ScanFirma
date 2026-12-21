#!/usr/bin/env bash
# Aggiunge ?v=<numero> agli import dei moduli JS, al CSS e allo script principale, cosi' un nuovo deploy
# cambia gli indirizzi e i browser non riusano file vecchi dalla cache.   Uso: stamp-version.sh <cartella-web> <numero>
set -euo pipefail
DIR="${1:?cartella web}"; V="${2:?numero versione}"
sed -i -E "s#(from '\./[A-Za-z0-9_-]+\.js)'#\1?v=${V}'#g" "$DIR"/js/*.js
sed -i -E "s#(src=\"js/main\.js)\"#\1?v=${V}\"#; s#(href=\"styles\.css)\"#\1?v=${V}\"#" "$DIR/index.html"
grep -c "?v=${V}" "$DIR"/js/*.js "$DIR/index.html"
