#!/usr/bin/env bash
# Construit le SITE INTERNET public du restaurant pour son propre projet Cloudflare Pages (adresse à part, ex. lespetitspotins.pages.dev) :
#   /             le site (site/index.html), dessiné depuis la version publiée dans l'espace réservé
#   /admin.html   l'espace réservé (éditeur du site, boutique) — non référencé par Google
# Réglages Cloudflare Pages : commande « bash scripts/site-build.sh », dossier de sortie « dist-site ».
# Le même site reste aussi disponible sur le site des applis : /caisse/site/
set -euo pipefail
R="$(cd "$(dirname "$0")/.." && pwd)"; D="$R/dist-site"
rm -rf "$D"; mkdir -p "$D/js/vendor" "$D/css" "$D/polices"
cp "$R"/site/*.html "$R"/site/*.js "$R"/site/*.css "$R"/site/*.svg "$D/"
cp -r "$R/site/apercus" "$D/apercus"
cp "$R/js/outils.js" "$D/js/"; cp "$R/js/vendor/supabase.js" "$D/js/vendor/"
cp "$R/css/commun.css" "$R/css/bistrot.css" "$R/css/applis.css" "$D/css/"
cp "$R"/carte/polices/*.woff2 "$R"/carte/polices/LICENCE* "$D/polices/"
cp "$R/js/config.js" "$D/js/config.js"
cat >> "$D/js/config.js" <<'FIN'
// Site internet sur sa propre adresse : liens vers les pages communes du site des applis
CONFIG.legalUrl = 'https://le-bistrot.pages.dev/caisse/legal.html';
CONFIG.carteVoirUrl = 'https://le-bistrot.pages.dev/caisse/carte/voir.html?c=';
CONFIG.sitePolices = './polices/';
FIN
sed -i 's#\.\./js/#./js/#g; s#\.\./css/#./css/#g' "$D"/*.html "$D"/*.js
cat > "$D/_headers" <<'FIN'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), microphone=(), geolocation=()
/admin.html
  X-Robots-Tag: noindex, nofollow
  Cache-Control: no-cache
/*.js
  Cache-Control: no-cache
FIN
printf 'User-agent: *\nDisallow: /admin.html\n' > "$D/robots.txt"
echo "Site internet construit : $(find "$D" -type f | wc -l) fichiers"
