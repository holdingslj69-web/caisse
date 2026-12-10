# Le Bistrot — dépôt « caisse » (Caisse, Espace gérant, Écran cuisine, Brigade, Ma Com')

Applis maison de Yannis Vacherie pour son bistrot **Les Petits Potins** (« Le Bistrot », 10 rue de Sèze, Lyon 6e, ouverture visée mars 2027).
Toujours **répondre en français**, simplement (« un enfant doit pouvoir l'utiliser »). Yannis n'est pas développeur : il veut le résultat, pas la technique.

## Règles permanentes
- **Conformité légale toujours** : RGPD (minimisation, consentements séparés, droit d'accès/suppression), loi Évin, droit de la consommation.
- **Fiscalité de caisse** (art. 286-I-3° bis CGI, BOI-TVA-DECLA-30-10-30) : inaltérabilité, sécurisation, conservation, archivage. Ne **jamais** déclarer la caisse « conforme » ni « certifiée » : voir `docs/CONFORMITE-FISCALE.md`.
- **Toujours des outils gratuits** (hébergement, IA, comptes).
- **Jamais de test sur la base de production** : tests sur Postgres local (`tests/fiscal/lancer.sh`, 62 contrôles), relancés par GitHub Actions.
- Ne jamais saisir de mot de passe, clé ou code à la place de Yannis.
- **Toutes les applis doivent marcher sans la caisse maison** (Yannis pourra choisir une caisse du marché certifiée) : chaque lien avec la caisse reste facultatif (essai/échec silencieux, jamais bloquant), et chaque donnée venant de la caisse doit aussi pouvoir arriver autrement (photo ou fichier d'un ticket Z / rapport de ventes, ou API d'une autre caisse).

## Où tournent les applis
- **Site unique Cloudflare Pages** (projet `le-bistrot`) : `/` accueil, `/caisse/` (ce dépôt), `/schedule/` (dépôt schedule).
  Construction : `bash scripts/cloudflare-build.sh` → `dist/`. Publication automatique à chaque push sur `main`.
  Schedule est récupéré à la construction ; `.github/workflows/synchro-schedule.yml` relance la construction quand Schedule change.
- **GitHub Pages** reste en secours : https://holdingslj69-web.github.io/caisse/
- **Base** : Supabase projet `schedule` (hgxpvmviywaudtrhosdl) pour caisse + Brigade + Schedule ; Supabase projet `fideles-du-seze` (aypsqrhjmobxduqogqvh) pour Les Fidèles.
  Scripts SQL dans `supabase/` (caisse_v1 … v21, brigade_v1/v2), à exécuter dans l'ordre dans le SQL Editor (ré-exécutables).
- **Lecture des photos de Brigade** : Worker Cloudflare `brigade-ia` (`worker/brigade-ia.js`, Workers AI gratuit, liaison `AI`).
- **Ma Com'** : `macom/` (adresse de la caisse suivie de `/macom/`), base `supabase/macom_v1.sql` puis `macom_v2.sql` (photothèque, salariés autorisés à déposer) (tables `macom_*`, stockage privé `macom`), IA par le Worker `brigade-ia`. Publication sur les réseaux : préparée dans l'appli, faite par Yannis en un geste (partage du téléphone) ; publication automatique (API Meta / Google) pas encore branchée.
- **Les Fidèles du Bistrot** : https://fideles-du-seze.pages.dev (Cloudflare Pages, déposé à la main ; son code n'est pas encore dans un dépôt).
  Lien caisse ↔ Fidèles : `supabase/fidelite_pont_caisse.sql`, fonction serveur `supabase/fideles/creer-fidele`.

## Organisation du code
- Vanilla JS (modules ES), sans framework ni étape de construction. `js/caisse.js` (caisse), `js/gestion.js` (espace gérant), `js/cuisine.js`, `js/impression.js`.
- Brigade : `brigade/` (appli d'origine en un fichier + `connexion.js` qui la branche sur Supabase).
- Ma Com' : `macom/index.html`, `macom/macom.js` (module ES), `macom/macom.css` (thème Fidèles par `../css/bistrot.css`).
- Thème commun « Fidèles » (vert bouteille #1f2a24, crème #f5efe4, or #c8a45c, titres Georgia) : `css/bistrot.css` et `css/applis.css`, **mêmes fichiers dans Schedule** ; menu des applis par le logo : `js/applis.js` (même fichier dans Schedule).
- Après une modification de l'interface : incrémenter `CACHE` dans `sw.js` et `version` dans `js/config.js`.
- Vérifier visuellement (Playwright, formats iPad 1180×820 et iPhone 390×844) avant de livrer.
