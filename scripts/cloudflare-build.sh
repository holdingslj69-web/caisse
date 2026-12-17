#!/usr/bin/env bash
# Construit le site unique « Le Bistrot » pour Cloudflare Pages :
#   /            page d'accueil (toutes les applis)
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
  case "$f" in supabase|tests|docs|worker|scripts|dist|dist-site|controles|README.md|ARCHITECTURE.md|CLAUDE.md) ;;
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

# Accueil et réglages du site
cp -R "$RACINE/scripts/accueil/." "$SORTIE/"
echo "Site construit : $(find "$SORTIE" -type f | wc -l) fichiers (caisse + schedule)"
