#!/usr/bin/env bash
# Construit le site unique « Le Bistrot » pour Cloudflare Pages :
#   /            l'appli unique du Bistrot (dossier suite/app : Accueil, Caisse, Planning, Factures, Stock…)
#   /applis/     l'ancienne page d'accueil (liens vers les applis déjà en service)
#   /caisse/     caisse, espace gérant, écran cuisine, Brigade (ce dépôt)
#   /schedule/   Schedule et la pointeuse (dépôt holdingslj69-web/schedule, récupéré à chaque construction)
# Réglages Cloudflare Pages : commande de construction « bash scripts/cloudflare-build.sh », dossier de sortie « dist ».
set -euo pipefail
RACINE="$(cd "$(dirname "$0")/.." && pwd)"
SORTIE="$RACINE/dist"
rm -rf "$SORTIE" && mkdir -p "$SORTIE/caisse" "$SORTIE/schedule"

# Caisse : tout le site, sans les fichiers de travail (scripts SQL, tests, documentation, Worker)
cd "$RACINE"
for f in *; do
  case "$f" in supabase|tests|docs|worker|scripts|dist|controles|suite|README.md|ARCHITECTURE.md|CLAUDE.md) ;;
    *) cp -R "$f" "$SORTIE/caisse/" ;;
  esac
done

# Schedule : dernière version publiée du dépôt schedule
TMP="$(mktemp -d)"
git clone --quiet --depth 1 https://github.com/holdingslj69-web/schedule.git "$TMP/schedule"
cd "$TMP/schedule"
for f in *; do
  case "$f" in supabase|tests|README.md|CLAUDE.md) ;;
    *) cp -R "$f" "$SORTIE/schedule/" ;;
  esac
done

# L'appli unique du Bistrot à la racine du site, l'ancienne accueil dans /applis/
cp -R "$RACINE/suite/app/." "$SORTIE/"
rm -f "$SORTIE/_headers"
mkdir -p "$SORTIE/applis"
cp "$RACINE/scripts/accueil/index.html" "$SORTIE/applis/index.html"
cp "$RACINE/scripts/accueil/_headers" "$SORTIE/_headers"
echo "Site construit : $(find "$SORTIE" -type f | wc -l) fichiers (appli du Bistrot + caisse + schedule)"
