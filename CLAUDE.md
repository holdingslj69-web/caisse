# Le Bistrot — dépôt « caisse » (Caisse, Espace gérant, Écran cuisine, Brigade, Ma Com', La Carte)

Applis maison de Yannis Vacherie pour son bistrot **Les Petits Potins** (« Le Bistrot », 10 rue de Sèze, Lyon 6e, ouverture visée mars 2027).
Toujours **répondre en français**, simplement (« un enfant doit pouvoir l'utiliser »). Yannis n'est pas développeur : il veut le résultat, pas la technique.

## Règles permanentes
- **Conformité légale toujours** : RGPD (minimisation, consentements séparés, droit d'accès/suppression), loi Évin, droit de la consommation.
- **Fiscalité de caisse** (art. 286-I-3° bis CGI, BOI-TVA-DECLA-30-10-30) : inaltérabilité, sécurisation, conservation, archivage. Ne **jamais** déclarer la caisse « conforme » ni « certifiée » : voir `docs/CONFORMITE-FISCALE.md`.
- **Toujours des outils gratuits** (hébergement, IA, comptes).
- **Jamais de test sur la base de production** : tests sur Postgres local (`tests/fiscal/lancer.sh` : contrôles fiscaux, QR fidélité, informations légales, registre, sauvegarde, version 16 ; puis `node tests/fiscal/scellement.mjs`), relancés par GitHub Actions.
- Ne jamais saisir de mot de passe, clé ou code à la place de Yannis.
- **Toutes les applis doivent marcher sans la caisse maison** (Yannis pourra choisir une caisse du marché certifiée) : chaque lien avec la caisse reste facultatif (essai/échec silencieux, jamais bloquant), et chaque donnée venant de la caisse doit aussi pouvoir arriver autrement (photo ou fichier d'un ticket Z / rapport de ventes, ou API d'une autre caisse).

## Où tournent les applis
- **Site unique Cloudflare Pages** (projet `le-bistrot`) : `/` accueil, `/caisse/` (ce dépôt), `/schedule/` (dépôt schedule).
  Construction : `bash scripts/cloudflare-build.sh` → `dist/`. Publication automatique à chaque push sur `main`.
  Schedule est récupéré à la construction ; `.github/workflows/synchro-schedule.yml` relance la construction quand Schedule change.
- **GitHub Pages** reste en secours : https://holdingslj69-web.github.io/caisse/
- **Base** : Supabase projet `schedule` (hgxpvmviywaudtrhosdl) pour caisse + Brigade + Schedule ; Supabase projet `fideles-du-seze` (aypsqrhjmobxduqogqvh) pour Les Fidèles.
  Scripts SQL dans `supabase/` (caisse_v1 … v27, brigade_v1/v2/v3), à exécuter dans l'ordre dans le SQL Editor (ré-exécutables).
- **Lecture des photos de Brigade** : Worker Cloudflare `brigade-ia` (`worker/brigade-ia.js`, Workers AI gratuit, liaison `AI`).
- **Ma Com'** : `macom/` (adresse de la caisse suivie de `/macom/`), base `supabase/macom_v1.sql` puis `macom_v2.sql` (photothèque, salariés autorisés à déposer) (tables `macom_*`, stockage privé `macom`), IA par le Worker `brigade-ia`. Publication sur les réseaux : préparée dans l'appli, faite par Yannis en un geste (partage du téléphone) ; publication automatique (API Meta / Google) pas encore branchée.
- **La Carte** : `carte/` (gérant : `index.html` ; page client du QR code et version papier : `voir.html?c=<adresse>`), base `supabase/carte_v1.sql` puis `carte_v2.sql` (styles de mise en page, cartes spéciales temporaires/événements) puis `carte_v3.sql` (réglages du texte : police, taille, couleur, italique… par ligne ; polices libres dans `carte/polices/`) puis `carte_v4.sql` (plats mis en avant, encadrés) (tables `carte_*`, lecture publique par `carte_publique` seulement). Assistant IA (mise en page, Inspiration à partir d'une image, création et retouche des cartes spéciales) par le Worker `brigade-ia` ; il suit toujours `REGLES_PRESENTATION` (règles d'une carte qui vend). Pas d'import du contenu d'une carte (retiré à la demande de Yannis). Allergènes (pictogrammes) **seulement pour la nourriture** ; vins : « Contient des sulfites » d'office et mentions obligatoires (catégorie, appellation, contenance, prix) imposées avant enregistrement et publication ; boissons : « Contient » facultatif (bière = gluten). Crée la carte depuis la caisse si elle existe (lien facultatif), sinon saisie à la main.
- **Mode d'emploi** : `aide/` (bouton de l'accueil et du menu des applis). Fiches dans `aide/guide.js` (à compléter à chaque nouvelle fonction), recherche par mots sans compte, assistant (Worker `brigade-ia`) avec les fiches proches et les erreurs techniques de l'appareil (journal `bistrot-erreurs` rempli par `js/applis.js`). Un problème → `aide_signalements` (`supabase/aide_v1.sql`), e-mail gratuit par FormSubmit (`js/signalement.js`) si possible, et toujours une alerte Schedule `probleme` (cloche + notification). Espace gérant › 🛟 Problèmes.
- **Accès de l'équipe** : Espace gérant › 🔑 Accès équipe, cases par salarié et par appli (`supabase/acces_v1.sql`, à exécuter avant `aide_v1.sql`). Contrôle dans la base par `public.acces_appli('<appli>')` (caisse, gestion, brigade, carte, macom, aide_ia, problemes) : **tout nouveau script de Brigade, La Carte ou Ma Com' doit utiliser `acces_appli('…')` au lieu de `peut_gerer()`** (sinon relancer `acces_v1.sql`, qui convertit tout seul).
- **Les Fidèles du Bistrot** : https://fideles-du-seze.pages.dev (Cloudflare Pages, déposé à la main ; son code n'est pas encore dans un dépôt).
  Lien caisse ↔ Fidèles : `supabase/fidelite_pont_caisse.sql`, fonction serveur `supabase/fideles/creer-fidele`.
  QR « points de ce repas » sur la note (`supabase/caisse_v23.sql`, réglages › Ticket client) : la caisse tire un code au hasard par ticket (client sans carte),
  Les Fidèles n'en gardent que l'empreinte (`supabase/fideles/points_ticket.sql`). Le client arrive sur `points.html#<code>` (ce dépôt), qui appelle la fonction serveur
  publique `supabase/fideles/points-ticket` (déployée sans « Verify JWT ») : création de la carte ou e-mail d'une carte existante, crédit unique par `crediter_achat`.
  Avoir → bon annulé et points retirés. Rien n'est écrit dans les tickets fiscaux ; tests `tests/fiscal/20_ticket_client.sql`.

## Organisation du code
- Vanilla JS (modules ES), sans framework ni étape de construction. `js/caisse.js` (caisse), `js/gestion.js` (espace gérant), `js/cuisine.js`, `js/impression.js`.
- Brigade : `brigade/` (appli d'origine en un fichier + `connexion.js` qui la branche sur Supabase).
- Ma Com' : `macom/index.html`, `macom/macom.js` (module ES), `macom/macom.css` (thème Fidèles par `../css/bistrot.css`).
- La Carte : `carte/carte.js` (gérant), `carte/voir.js` (page client), `carte/commun.js` (allergènes, mise en forme partagée).
- Thème commun « Fidèles » (vert bouteille #1f2a24, crème #f5efe4, or #c8a45c, titres Georgia) : `css/bistrot.css` et `css/applis.css`, **mêmes fichiers dans Schedule** ; menu des applis par le logo : `js/applis.js` (même fichier dans Schedule).
- Après une modification de l'interface : incrémenter `CACHE` dans `sw.js` et `version` dans `js/config.js`.
- **Pied de page sur toutes les pages de toutes les applis** : nom de l'appli, version (`js/config.js` du dépôt), liens À propos · Mentions légales · CGV · Confidentialité
  vers la page publique `legal.html` (`js/legal.js`, identité de l'établissement par `caisse_infos_legales()` de `supabase/caisse_v24.sql`, réglages › Informations légales).
  Une page statique pose `<footer class="pied-bistrot" data-appli="…"></footer>` (rempli par `js/applis.js`) ; un écran dessiné par le code appelle `piedDePage('…')`.
  Toute nouvelle page ou appli doit en avoir un. Textes légaux = modèles à faire relire ; ne jamais y écrire que la caisse est « conforme » ou « certifiée ».
- Espace gérant › Journal : registre par journée (Année › Mois › Journée : ouverture, notes, journal d'événements, Z) et recherche d'une note (date, montant ±5 %, n°, table, serveur, plat) avec duplicata inscrit au journal (`supabase/caisse_v25.sql`, lecture seule des données fiscales, tests `tests/fiscal/22_registre_journees.sql`). La journée d'un événement du journal est calculée à la lecture (`caisse_journee_de`), jamais écrite dans la table scellée.
- **Sauvegarde par e-mail** (`supabase/caisse_v26.sql`, `scripts/sauvegarde_journees.py`, workflow `sauvegarde-journees.yml` toutes les heures) : copie complète de chaque journée clôturée (JSON exact + CSV des notes + LISEZMOI) envoyée à `caisse_parametres.sauvegarde_email` par Gmail (secrets GitHub `CAISSE_CODE_CONTROLE`, `GMAIL_ADRESSE`, `GMAIL_MOT_DE_PASSE`, les mêmes que le contrôle mensuel). Réglages › 💾 Sauvegarde par e-mail ; Journal › « Envoyer la copie par e-mail ». Envoi réussi inscrit au journal (`sauvegarde_envoyee`) ; tests `tests/fiscal/23_sauvegarde_email.sql`. Copie en plus des archives, jamais à leur place.
- **Version fiscale 16** (`supabase/caisse_v27.sql`, version 16.0) : sceaux ECDSA P-256 par le Worker Cloudflare `signature-caisse` (`worker/signature-caisse.js`, D1 liée en `DB` ; clé privée hors Supabase ; registre externe qui refuse de re-signer un numéro), n° de caisse dans l'empreinte des tickets (format 2), journal enrichi (versions, codes refusés, appareil retiré, vérifications), exports scellés pour clé USB (CSV + README_STRUCTURE + `.sceau.json`), vérification « CHAÎNE INTÈGRE » et contrôle d'un fichier de clé USB (Espace gérant › Contrôle fiscal). Tests `24_version_fiscale_16.sql` + `tests/fiscal/scellement.mjs` (Node 22). Doc : `docs/CONFORMITE-FISCALE.md` § 15. Formation = base séparée, mention « FORMATION - NON VALABLE ».
- Espace gérant : complet sur ordinateur, iPad et téléphone (onglet « Chiffres clés » en premier ; onglets en bas sur petit écran).
- Vérifier visuellement (Playwright, formats iPad 1180×820 et iPhone 390×844) avant de livrer.
