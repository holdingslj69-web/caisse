# Caisse du Bistrot

Logiciel de caisse maison du Bistrot, sur le modèle de L'Addition : appli web installable (PWA), 100 % gratuite, reliée à Schedule (même équipe, mêmes codes).

## Adresses
Toutes les applis sont sur **un seul site** : https://le-bistrot.pages.dev (page d'accueil avec toutes les applis).
- Caisse : https://le-bistrot.pages.dev/caisse/ · Espace gérant : `/caisse/gestion.html` · Écran cuisine : `/caisse/cuisine.html` · Brigade : `/caisse/brigade/`
- Schedule : https://le-bistrot.pages.dev/schedule/ · Pointeuse : `/schedule/pointeuse.html`
- Les Fidèles du Bistrot : https://fideles-du-seze.pages.dev (adresse inchangée, pour les QR et cartes Wallet des clients)
- Secours : https://holdingslj69-web.github.io/caisse/ et https://holdingslj69-web.github.io/schedule/

## Nouveautés v2 (façon L'Addition)
- **Plan de salle** : salles multiples (Salle, Terrasse, Mezzanine…), tables rondes, carrées ou rectangulaires placées à la souris, comptoir, murs, zones, plantes, portes. Sur la caisse : couleur selon l'état (libre, occupée, addition imprimée), montant, temps écoulé, serveur, suite en attente.
- **Suites** (Direct, Suite 1, 2, 3…) avec suite par défaut par catégorie, bons de cuisine regroupés par suite et bouton **Réclamer**.
- **Options** : cuisson, accompagnements, suppléments payants, choix obligatoires.
- **Division de la note** : paiement d'une partie des articles (ticket séparé) ou en parts égales.
- **Transfert** de toute la table ou de quelques articles vers une autre table.
- **Addition provisoire** (document non fiscal, tracé dans le journal).
- **Back-office sur ordinateur uniquement** ; sur iPad et téléphone, l'espace gérant n'affiche que les **chiffres clés** (CA, en cours, couverts, ticket moyen, ventes par heure, top ventes, serveurs).

## Deux écrans
- **`caisse.html` — la caisse** (iPad maître + téléphones de prise de commande) : choix du serveur et code personnel (celui de la pointeuse Schedule), plan de salle (salles, terrasse), vente comptoir, carte par catégories, quantités, notes cuisine, remises et offerts, envoi des bons en cuisine et au bar, encaissement multi-moyens (espèces avec rendu monnaie, CB, titres-restaurant, chèque), note imprimée d'office à partir de 25 €, tickets du jour, duplicatas, annulation par avoir (responsables), ouverture du tiroir, rapport X. Verrouillage automatique de l'iPad après 5 minutes.
- **`index.html` — l'espace gérant** : carte (catégories, articles, prix, TVA, envoi cuisine/bar, mise en vente — tout se modifie en un geste), tables, ventes (CA, TVA, règlements, meilleures ventes, par serveur), export comptable CSV, clôtures Z, journal des événements, vérification d'intégrité, archive fiscale, mentions de l'établissement, imprimantes, appareils autorisés.

## Conformité (article 286, I, 3° bis du CGI)
- **Inaltérabilité** : tickets, clôtures et journal ne peuvent être ni modifiés ni supprimés (blocage dans la base) ; une erreur se corrige par un avoir.
- **Sécurisation** : chaque enregistrement est numéroté sans trou, chaîné au précédent (SHA-256) et signé (HMAC, clé secrète inaccessible depuis l'appli). Le bouton « Vérifier l'intégrité » contrôle toute la chaîne.
- **Conservation** : clôtures journalières, mensuelles et annuelles automatiques, avec grand total perpétuel.
- **Archivage** : export signé d'une période (à garder 6 ans).
- Journal des événements : connexions, annulations après envoi, remises, offerts, duplicatas, tiroir, changements de prix, clôtures, archives.
- Depuis la loi de finances pour 2026, l'attestation individuelle de l'éditeur est de nouveau admise : pour une caisse développée en interne, c'est l'exploitant (éditeur de son propre logiciel) qui la rédige.

## Installation (gratuite)
1. **Base** : dans Supabase (projet de Schedule) › SQL Editor, exécuter dans l'ordre les scripts `supabase/caisse_v1.sql` à `supabase/caisse_v11.sql` (il n'y a pas de v7). Schedule doit être à jour (v15).
2. **Fichiers** : GitHub Pages (ce dépôt). Paramètres dans `js/config.js`.
3. **Espace gérant** : se connecter avec le compte de Schedule, remplir Réglages (mentions légales), créer la carte et les tables.
4. **Appareils** : onglet **📱 Appareils** de l'espace gérant › « Créer un code », puis taper le code sur le téléphone ou l'iPad (sur téléphone, l'espace gérant affiche un bouton « Autoriser un autre appareil (code) »). Pour l'ordinateur lui-même : « Utiliser cet ordinateur comme caisse ». Installer ensuite l'appli sur l'écran d'accueil.

## Matériel conseillé
- Imprimantes thermiques **Epson réseau compatibles ePOS** (ex. TM-m30III en salle, TM-T20IV-L ou TM-m30III en cuisine et au bar), adresse IP fixe. Impression directe depuis l'iPad, sans pilote.
- Tiroir-caisse branché sur l'imprimante de la salle (prise RJ11/RJ12) : il s'ouvre aux encaissements en espèces.
- Terminal CB indépendant (le montant est saisi en « Carte bancaire »).

## Limites de la v1 (prochaines étapes)
- Pas de mode hors ligne : il faut internet pour encaisser.
- Pas encore de partage de l'addition par article ni de règlement partiel en plusieurs fois.
- Liens à venir : Ma Com' (chiffres de ventes pour les idées de publication). Brigade : voir plus bas.

## Nouveautés v3 à v5

- **v3** : numéros de place (option dans Réglages), bons cuisine et additions par place.
- **v4** : diviser un article en N parts (nombre libre), addition séparée sur une sélection d'articles.
- **v5** : liaison avec **Les Fidèles du Bistrot** — scan de la carte client (caméra ou code), points crédités à l'encaissement et retirés en cas d'avoir, café de l'abonnement et cadeaux fidélité offerts sur la note.
  - Scripts : `supabase/caisse_v5.sql` (projet caisse/Schedule) et `supabase/fidelite_pont_caisse.sql` (projet fidélité).
  - Liaison : Espace gérant › Réglages › « Liaison Les Fidèles du Bistrot » (clé publique + code obtenu par `select pont_caisse_nouveau_code();`). Aucune clé n'est stockée dans ce dépôt.
- Écrans façon L'Addition : salle en plan ou en liste avec recherche par numéro, prise de commande avec colonne d'actions, suites « Direct / Suite 1 / Suite 2 », tuiles colorées avec compteur, catégories à droite, encaissement par suggestions (le restant, une part, montant libre, sélection de produits).

## Nouveautés v6

- **Encaissement en 3 colonnes** : à gauche la note de la table, au milieu la note partielle (on y met les articles un par un, « Tout », ou par place) avec dessous les paiements (le restant, parts égales, montant libre, billets) et la division d'un article (✂), à droite ce qui a déjà été réglé (tickets de la table, réimpression).
  Sans rien choisir, toucher un moyen de paiement règle toute la table.
- **Note « repas complet »** : après le règlement, choix entre note détaillée et note « N x Repas complet » (nombre de couverts choisi à ce moment-là), pour les notes de frais. Le ticket fiscal ne change pas ; toute réimpression est un duplicata tracé.
- **Raccourci « Réclamer »** dans la colonne d'actions : réclame en un geste la prochaine suite en attente.
- **Logos des catégories** (emoji ou image) : Espace gérant › Carte › Modifier la catégorie. Script : `supabase/caisse_v6.sql`.
- La carte ne remonte plus quand on ajoute un produit.

## Nouveautés v7–v8

- **Nouveau fidèle** depuis la note ou l'encaissement : QR vers l'appli fidélité, le client crée sa carte sur son téléphone, on la scanne et les points de la note sont crédités.
- **Glisser un article vers la gauche** pour le supprimer. Déjà envoyé en cuisine : motif obligatoire, accord d'un responsable (son code) si le profil ne le permet pas, bon d'annulation en cuisine et **ticket à signer** (serveur, qui a annulé, qui a autorisé).
- **Profils** sur la caisse (bouton 👥) : Administrateur, Directeur, Manager, Serveur, avec des droits cochables par profil, appliqués aussi côté base. Script : `supabase/caisse_v8.sql`.

## Nouveautés v9 : fermeture de caisse

Bouton 🌙 **Fermeture** sur la caisse (droit « Fermer la caisse ») : 1. tables encore ouvertes, 2. comptage du tiroir billet par billet (ou le total), sorties d'espèces, 3. total du TPE, titres-restaurant, chèques, 4. écarts attendu / compté, fond laissé pour demain et somme à remettre en banque. Ticket de fermeture imprimé, fermetures numérotées et non modifiables, réimpression des 30 dernières. Script : `supabase/caisse_v9.sql`.

## Nouveautés v12 : ouverture de caisse

- Bandeau « La caisse n'est pas encore ouverte » sur la salle, et bouton ☀️ dans la barre. Le responsable (droit « Ouvrir et fermer la caisse ») compte le fond de caisse billet par billet ou tape le total ; la caisse calcule l'écart avec le fond laissé à la dernière fermeture et imprime un ticket d'ouverture à signer.
- Ouvertures numérotées, non modifiables, inscrites au journal signé. Une seule ouverture à la fois : il faut fermer avant de rouvrir. La fermeture reprend le fond compté à l'ouverture.
- Écran ☀️ **Aujourd'hui** (toute l'équipe) : état de la caisse, CA encaissé, tickets, couverts, en cours, et qui est connecté sur quel appareil.
- L'ouverture n'est pas obligatoire pour prendre des commandes ou encaisser : c'est un contrôle du tiroir, pas un verrou.
- Script : `supabase/caisse_v12.sql` (après v9 ; indépendant de v10 et v11).

## Nouveautés v10 : carte et stock sur la caisse

- ✏️ **Carte** (droit « Modifier la carte ») : les produits rangés comme sur l'écran de vente ; toucher pour modifier (nom, prix, TVA, envoi, couleur, catégorie), ＋ pour ajouter, appui long puis glisser pour déplacer, retirer de la vente ; catégories avec logo et couleur.
- 📦 **Stock** : produits de stock en continu ou par service (bouton « Nouveau service »), entrées, pertes, inventaires, historique, alerte et blocage quand c'est épuisé. Chaque produit de la carte peut retirer une fraction d'un produit de stock (1 verre = 1/6 de bouteille, 1 demi = 1/50 de fût). Décompte automatique à la commande, remis en stock si l'article est annulé. Badges « reste 2 » / « Épuisé » sur la carte.
- Lien avec l'appli des factures : référence externe sur chaque produit de stock et fonction `caisse_stock_facture` pour faire entrer une livraison facturée.
- Script : `supabase/caisse_v10.sql`.

## Nouveautés v11 : postes de production et écran cuisine

- **Postes de production** (Espace gérant › Réglages) : Cuisine et Bar au départ, ajoute Cave, Pizza, Pâtisserie… Chaque produit part vers un poste (ou nulle part). Une imprimante par poste, facultative.
- **Écran cuisine** `cuisine.html` (tablette en cuisine ou au bar, autorisée avec un code d'appairage, sans code serveur) : les bons arrivent tout seuls avec un bip, du plus ancien au plus récent. Table, couverts, serveur, heure, minuteur (orange après 10 min, rouge après 20 min), suites, options, notes, places. On touche une ligne pour la barrer, puis « Commencer », « Prêt ✓ », « Servi ». Filtre par poste, mode clair ou sombre, rappel des bons servis.
- **Compléments sans effacer l'historique** : réclame d'une suite, annulation après envoi (avec motif), quantité ajoutée, note changée, articles transférés : chaque cas crée un nouveau bon au poste concerné. Si la table change, les bons affichés suivent (« T 9 (ex 5) »).
- **Sur la caisse** : bouton 🔔 « N prêts » quand la cuisine a fini un bon, liste des plats à servir et bouton « Servi ✓ ».
- Script : `supabase/caisse_v11.sql`. Tant qu'il n'est pas exécuté, la caisse continue de marcher comme avant (Cuisine et Bar, bons imprimés).

## Design MARGE+ POS

Une seule identité graphique (vert forêt, sauge, ivoire ; orange pour ce qui attend, rouge doux pour les tables occupées), adaptée à chaque appareil. Rien n'a été retiré : suites, places, options, réclame, division, transfert, annulation avec motif, fidélité, stock, ouverture et fermeture de caisse restent là.

- **Tablette en paysage** : trois colonnes. À gauche le plan de salle (onglets Salle / Terrasse, tables en grandes cases colorées : vert libre, rouge doux occupée, orange addition demandée ou paiement commencé ; « Plan » affiche le vrai plan en grand quand aucune table n'est ouverte). Au centre la prise de commande : catégories en haut, cartes produits avec photo, prix TTC et disponibilité. À droite le ticket : table, couverts, serveur, lignes avec − et +, options et commentaires, HT, TVA, total TTC, et les actions Envoyer cuisine, Diviser, Remise, Autres. En bas : Retour, Envoyer, Cuisine (réclamer la suite suivante), Imprimer, Encaisser.
- **iPhone, une main** : barre de navigation basse (Salle, Commandes, Caisse, Plus) et actions principales en bas de l'écran. Accueil (serveur, état du service, tables occupées, prêts à servir), salle en grille de deux colonnes avec filtres (Toutes, Salle, Terrasse, Libres, Occupées), prise de commande avec barre « N articles · total · Voir le ticket », ticket avec grands boutons − et +, « Envoyer cuisine » ou « Encaisser » sous le pouce, et encaissement simple (total, déjà réglé, reste, Espèces, Carte bancaire, Titres restaurant, Autre ; Tout, Par personne, Montant ou Articles). Les fenêtres s'ouvrent en feuille depuis le bas.
- **Ordinateur** : l'espace gérant garde ses tableaux et réglages, avec la même palette.
- **Photos des plats** : Carte (✏️ sur la caisse) › produit › Photo. L'image est recadrée et réduite sur l'appareil (≈ 30 Ko). Script : `supabase/caisse_photos.sql` (indépendant des numéros vN, après v10). Sans lui, les cartes montrent le logo de la catégorie.
- **Réseau** : bandeau quand la connexion tombe ; les articles tapés restent sur l'appareil (même après un rechargement) et partent tout seuls au retour du réseau.
- **Terminal de paiement** : aucun paiement bancaire n'est simulé. `js/paiement.js` prévoit le branchement d'un TPE connecté plus tard (`brancherTerminal`) ; aujourd'hui le montant se tape sur le TPE indépendant.
- Fichiers : `css/marge.css` (design system), `js/icones.js` (icônes), `js/paiement.js` ; écrans dans `js/caisse.js` (`vueService` pour la tablette, `vueMobile` et `vueCommandeTel` pour le téléphone).

## Nouveautés v21 : nouveau fidèle en 20 secondes
- Sur une note : 👤 Client › « Nouveau fidèle ». Le serveur tape le prénom et l'e-mail (téléphone et anniversaire facultatifs), le client coche lui-même « 18 ans ou plus » et « règlement » (SMS promo : case séparée, facultative). La carte est créée tout de suite dans Les Fidèles et ajoutée à la note ; le client reçoit un e-mail pour la retrouver sur son téléphone. Si l'e-mail a déjà une carte, elle est simplement ajoutée.
- Côté Fidèles : fonction serveur `creer-fidele` (`supabase/fideles/creer-fidele/index.ts`) et fonctions réservées au serveur à la fin de `supabase/fidelite_pont_caisse.sql`. Côté caisse : `supabase/caisse_v21.sql`.

## Nouveautés v20 : ouvrir la journée avant de servir
- Tant que la journée (ou le service du soir après une fin de service) n'est pas ouverte, le plan est grisé avec un gros bouton **☀️ Ouvrir la journée**. Seuls les profils avec le droit « Fermeture » peuvent l'ouvrir ; un serveur voit « Attends qu'un responsable ouvre la journée ».
- Le blocage est aussi dans la base : aucune table, aucun article, depuis aucun appareil, tant que ce n'est pas ouvert. Les tables restées ouvertes peuvent toujours être encaissées.
- Une ouverture d'hier jamais fermée ne compte plus. À l'ouverture, les journées oubliées (sans fin de journée) sont clôturées automatiquement (Z).
- Script : `supabase/caisse_v20.sql` (après v19).

## Nouveautés v18 : fin de journée à la fermeture du soir
- À la fermeture de caisse, choisir **🌙 Fin de journée** (le soir) ou **☕ Fin de service** (le midi). La fin de journée fait tout de suite la clôture Z, imprimée sur le ticket de fermeture.
- Une vente faite après le Z part sur la journée suivante.
- L'ouverture affiche et inscrit au journal **« Ouverture de la journée »** (première du jour) ou **« Ouverture du service »**.
- Script : `supabase/caisse_v18.sql` (après v17).
- v19 : la fin de journée est refusée tant qu'une table a des articles (il faut les encaisser ; une fin de service reste possible). Les tables restées vides sont libérées à la fin de journée. Script : `supabase/caisse_v19.sql`.

## Retour aux écrans classiques (v13)

À la demande, la caisse reprend la disposition d'avant, plus rapide en service : plan de salle en plein écran ; prise de commande avec actions à gauche, note, tuiles de couleur et **catégories en colonne à droite** (y compris sur iPhone, onglet Carte). Le **plan est réaliste** : parquet, murs, tables en bois avec leurs chaises selon le nombre de places, nappe colorée selon l'état (corail occupée, ambre à régler), bar, plantes, porte. Palette pastel d'origine. Ce qu'a apporté MARGE+ reste : menu ☰ des outils, photos des plats sur les tuiles, bandeau hors connexion, ouverture de caisse, − / + sur la note, écran cuisine. Styles : `css/salle.css` (chargé en dernier).
- v14 : la liste des tables défile ; outils de la salle dans une colonne à gauche (Sans table, Plan/Liste, n° de table, salles, ventes sans table) pour que le plan prenne tout l'écran ; bandeau vertical « Envoi » (Auto, Direct, à suivre 1 à 4) et « Place » (table, P1, P2…, ＋) à côté des catégories dans la prise de commande, iPhone compris. Les places s'activent dès qu'on en choisit une.

## v15 — renforcement fiscal (non déclaré conforme)

Exigences de l'article 286-I-3° bis du CGI et du BOFiP BOI-TVA-DECLA-30-10-30 : voir **`docs/CONFORMITE-FISCALE.md`** (mécanismes, limites, points à faire valider). Script : `supabase/caisse_v15.sql`. Tests automatisés : `tests/fiscal/` (62 contrôles, relancés par GitHub Actions). Le logiciel **ne doit pas être présenté comme conforme** avant validation technique et juridique et obtention du justificatif (certificat ou attestation).

## Style commun à toutes les applis (thème des Fidèles du Bistrot)

Même thème que Les Fidèles du Bistrot : bandeau vert bouteille, fond crème, touche d'or, titres en Georgia (police du système : rien n'est chargé depuis internet). Fichiers : `css/bistrot.css` (chargé en dernier, ne change que couleurs, polices et en-têtes), `css/applis.css` (polices + menu), `js/applis.js` (menu des applis, même fichier dans Schedule). **Toucher le logo** (caisse, espace gérant, écran cuisine, Brigade, Schedule) ouvre la liste des applis. Icônes C (caisse), K (cuisine), B (Brigade), S (Schedule) au même style.

## Brigade (factures fournisseurs, prix, inventaire, food cost)

`brigade/` : l'appli Brigade, reprise de l'artefact « Brigade, atelier du chef » fait sur Claude, servie avec la caisse (adresse de la caisse suivie de `/brigade/`).
- **Accès** : bouton « Brigade › » de l'espace gérant, ou directement. Même compte que la caisse et Schedule (gérant, administrateurs, managers) ; déjà connecté si l'espace gérant l'est sur le même appareil.
- **Données** : table `brigade_docs` du même projet Supabase, une par établissement (gérant et responsables partagent les mêmes factures, prix et inventaires). Script : `supabase/brigade_v1.sql`, à exécuter une fois dans le SQL Editor.
- **Fichiers** : `brigade/index.html` (l'appli, telle que l'artefact), `brigade/runtime.js` + `brigade/connexion.js` (connexion et branchement sur Supabase à la place des services de Claude).
- **Lecture en photo** (factures, bons de livraison, relevés, tickets Z, étiquettes d'inventaire) et assistant : **Worker Cloudflare `brigade-ia`** (`worker/brigade-ia.js`, compte Cloudflare de la holding), avec l'IA gratuite de Cloudflare (Workers AI, 10 000 neurons/jour inclus, aucune clé). Adresse dans `js/config.js` (`iaUrl`). Le Worker vérifie auprès de Supabase que l'appelant est gérant ou responsable, et ne garde rien. Les PDF ne sont pas lus : photo ou capture d'écran. Secours possible : fonction Supabase `brigade-ia` (Gemini gratuit avec `GEMINI_API_KEY`, ou Claude payant) en remettant `iaUrl: null`.
- **Pas encore branché hors de Claude** : la dictée.
- **Reliée à la caisse** (`supabase/brigade_v2.sql`, après brigade_v1) :
  - livraison pointée dans Brigade → entrée en stock dans la caisse (lien par « Nom sur les factures Brigade » du produit de stock, sinon par le nom ; kg/g et L/cl/ml convertis ; une facture n'entre qu'une fois) ;
  - ventes de la caisse → Brigade (CA HT par taux, couverts, ventes par produit), mises à jour toutes seules à l'ouverture de Brigade : plus besoin d'importer un fichier L'Addition.
- **Prochaine étape** : food cost des articles de la carte (quand les fiches techniques seront reprises).

### MARGE+ : mercuriale automatique, stock théorique, BL chiffrés (brigade_v3)
- **Mercuriale automatique** : chaque produit d'une facture ou d'un bon de livraison devient un article de l'inventaire (Inventaire › Mercuriale), avec son dernier prix. Un article supprimé ne revient plus tout seul.
- **Un BL = une entrée en stock** : dans le stock théorique de Brigade et, pour les produits reliés, dans le stock de la caisse. Une facture compte comme entrée seulement s'il n'y a pas de BL de ce fournisseur ce mois-là.
- **BL chiffré** : son prix est gardé et comparé au prix facturé en fin de mois (onglet Mois) ; l'écart s'ajoute à la demande d'avoir.
- **Stock théorique** (Inventaire › Stock) : dernier inventaire validé + livraisons − ventes de la caisse passées par les fiches techniques − pertes déclarées. Valeur au dernier prix d'achat, stock minimum par article (« à commander »), stocks négatifs, écart avec l'inventaire en cours (démarque), export CSV.
- Script : `supabase/brigade_v3.sql` (ventes de la caisse depuis le dernier inventaire), à exécuter après `brigade_v2.sql`.


## Ma Com' (réseaux sociaux, avis clients, idées)

`macom/` : la communication du Bistrot, servie avec la caisse (adresse de la caisse suivie de `/macom/`). Même compte que la caisse, Brigade et Schedule (gérant, administrateurs, managers). **Ne dépend pas de la caisse.**
- **Installation** : `supabase/macom_v1.sql` dans le SQL Editor (projet `schedule`), une fois. Tables `macom_reglages`, `macom_publications`, `macom_avis` ; stockage privé `macom` (un dossier par établissement, 50 Mo par fichier).
- **Publier** : photo ou vidéo prise ou choisie sur le téléphone ; photo recadrée (portrait 4:5, carré, story 9:16) et retouchée automatiquement dans le téléphone ; légende écrite par l'assistant (il regarde la photo) ; réseaux, format, date. Circuit : idée → à valider (managers) → validée (gérant et administrateurs) → publiée.
- **Publication** : « Partager » copie le texte et ouvre le menu de partage du téléphone (Instagram, Facebook, TikTok…), puis « C'est publié ». Sur ordinateur : télécharger la photo et copier le texte. La publication automatique (API Meta et Google) demande la validation des comptes par Meta et Google : à brancher plus tard.
- **Avis clients** : l'avis est recopié dans l'appli, l'assistant prépare une réponse, on la copie sous l'avis. QR code « laisser un avis Google » à imprimer (demande à tous les clients, sans contrepartie).
- **Idées de l'agent** : propositions pour 2 semaines selon la saison, les fêtes (dont la Fête des Lumières), le rythme visé et ce qui est déjà publié ; ajout au planning en un geste. Rappel sur l'accueil si rien n'est prévu dans les 3 jours.
- **Règles** : loi Évin (texte qui parle d'alcool repéré, mention sanitaire ajoutée, consignes à l'assistant), droit à l'image (accord obligatoire si on reconnaît des personnes), pas de faux avis ni d'avis récompensés.
- **IA** : Worker Cloudflare `brigade-ia` (gratuit), le même que Brigade.
- **Photothèque** (`supabase/macom_v2.sql`, après v1) : dépôt de plusieurs photos et vidéos d'un coup (un shooting), note, favoris, filtres (nouvelles, pas encore publiées, vidéos) ; « Publier avec cette photo » ou « Choisir dans la photothèque » dans l'éditeur. La photo est recopiée (recadrée/retouchée) pour la publication ; la vidéo est reprise telle quelle ; supprimer une publication ne supprime jamais un fichier de la photothèque.
- **Qui dépose** : le gérant et les responsables, plus les salariés cochés dans Réglages › « Qui peut déposer des photos » (il leur faut un compte Schedule). Un salarié autorisé ne voit qu'un écran « Déposer » et ses propres dépôts (fichiers dans `<établissement>/depots/<son identifiant>/`). À chaque dépôt : autorisation d'utiliser les photos (droit d'auteur, obligatoire) et accord des personnes reconnaissables (droit à l'image). Les nouveautés apparaissent sur l'accueil du gérant.

## La Carte (carte des clients : QR code et papier)

`carte/` : la carte du restaurant pour les clients, servie avec la caisse (adresse de la caisse suivie de `/carte/`). Même compte que la caisse, Schedule et Ma Com' (gérant, administrateurs, managers). **Marche sans la caisse** : tout peut se saisir à la main.
- **Installation** : `supabase/carte_v1.sql` dans le SQL Editor (projet `schedule`), une fois (ré-exécutable). Tables `carte_reglages`, `carte_rubriques`, `carte_plats`.
- **Création automatique** : si la caisse maison est là, chaque ouverture de l'appli ajoute à la carte les catégories et articles en vente qui n'y sont pas encore (jamais d'écrasement de ce qui a été écrit). Les **prix suivent la caisse** et un article retiré de la vente disparaît de la page client (réglage « Les prix et la disponibilité suivent la caisse »). Lien facultatif : si la caisse n'existe pas, rien ne bloque.
- **À compléter dans l'appli** : nom affiché, description, 14 allergènes, origine des viandes, « fait maison », végétarien, ordre, plats masqués. Liste « points à vérifier » : prix manquant, allergènes non renseignés, origine de viande absente.
- **Page client** (`carte/voir.html?c=<adresse>`) : ouverte par le QR code des tables, publique seulement une fois « mise en ligne », sans compte, sans cookie ni suivi, toujours à jour. Lecture par la fonction `carte_publique` (rien d'autre n'est lisible sans compte).
- **Impression** : feuille A4 de 4 chevalets QR à découper ; carte papier A4 en deux colonnes, texte ajusté pour tenir sur une page (aperçu possible avant la mise en ligne, `voir.html?apercu=1&papier=1`).
- **Mentions** : prix nets TTC service compris, allergènes sous chaque plat (« nous consulter » si non renseignés), origine des viandes, définition du « fait maison », adresse.
- **Rubriques par genre** : Cuisine, Vins, Autres boissons. Boissons et vins : contenance obligatoire (12 cl, 46 cl, 75 cl…), plusieurs contenances sur une même ligne (verre, pot, bouteille), chacune pouvant suivre le prix d'un article de la caisse ; un article choisi ainsi est regroupé (plus de ligne en double).
- **Vins** (guides DGCCRF) : catégorie obligatoire (AOC/AOP + appellation — « Champagne » seul —, IGP + nom, « Vin de France », vin de l'UE, autre pays), contenance et prix ; facultatif mais exact : domaine, cuvée, millésime, couleur, cépages, degré, région, « Agriculture biologique » (si certifié). Rappel loi Évin dans la fiche. Afficher à l'extérieur le prix d'au moins 5 vins : la carte papier convient.
- **Fiche descriptive dans la caisse** : appui long (ou clic droit) sur la touche d'un produit → nom de carte, dénomination du vin, toutes les contenances et prix, description, allergènes, origine, fait maison, note « Pour l'équipe » (jamais sur la carte des clients), bouton « Ajouter ». Le toucher simple ajoute le produit comme avant. Données par `carte_fiches_caisse` (jeton de l'appareil) ; sans La Carte, la fiche montre le nom et le prix.

### La Carte : assistant et cartes spéciales (`supabase/carte_v2.sql`, après v1)
- **Styles** de la page client et du papier : Bistrot, Petit Potin (crème, vert, rouge), Ardoise, Épuré ; papier sur une ou deux colonnes.
- **✦ Assistant mise en page** (Ma carte) : propose un style, l'ordre des rubriques et des descriptions plus appétissantes (sans ajouter d'ingrédient) ; on coche ce qu'on garde.
- **Cartes spéciales** (temporaires, événements) : propre QR code, dates (avant/après : message aux clients), formule à prix unique, style. Création et retouche par l'assistant (prix seulement s'ils sont donnés, jamais d'allergènes : à cocher plat par plat ; les allergènes cochés sont gardés à chaque retouche). Dupliquer pour l'année suivante.
- **IA** : Worker Cloudflare `brigade-ia` (gratuit).
- **🎨 Inspiration** (Ma carte) : une image d'une carte qui plaît (photo ou PDF, 3 images au plus ; PDF transformé en images par pdf.js comme dans Brigade). L'assistant ne regarde que l'allure (couleurs, polices, titres) et propose 3 mises en page pour la carte du Bistrot (fidèle, sobre, audacieuse), avec aperçu téléphone et papier ; ni texte, ni logo, ni dessin repris. Couleurs, tailles et polices vérifiées (contraste ≥ 4,5, 2 polices au plus, descriptions ≥ 90 %, prix jamais plus voyants que le nom). L'image n'est pas enregistrée. (L'ancien « Importer une carte » a été retiré.)
- **Allergènes** : seulement pour la nourriture (alertes et « nous consulter ») ; les vins affichent d'office les sulfites. Pictogrammes maison (14 allergènes, `PICTOS` dans `carte/commun.js`) sous chaque plat, légende des allergènes présents en bas de la carte et raccourci « ⓘ Allergènes » dans le sommaire.

### La Carte : règles de présentation (`supabase/carte_v4.sql`, après v3)
- **Règles d'une carte qui vend** (`REGLES_PRESENTATION` dans `carte/carte.js`), données à l'assistant à chaque demande (mise en page, cartes spéciales, retouches, Inspiration) : lecture en diagonale (milieu, haut droite, haut gauche ; haut de la colonne de droite sur papier), plats à vendre en 1re ou 2e position, 1 encadré par rubrique, 5 à 7 plats par rubrique, pas de colonne de prix ni de pointillés, prix discrets sans « € », lisibilité.
- **★ Mettre en avant** (fiche du plat et cartes spéciales) : le plat est encadré sur la carte ; un seul par rubrique proposé.
- **Prix** : sans pointillés et sans « € » par défaut (seulement si la mention du bas dit « prix en euros », obligatoire) ; les deux se remettent dans l'Assistant mise en page.
- **💡 Conseils de présentation** dans Ma carte (non bloquants) : trop de plats, plusieurs encadrés, encadré trop bas, aucun encadré.
- L'assistant propose de remonter les plats encadrés en tête et, au plus, un plat à encadrer par rubrique (décoché : c'est au restaurateur de choisir selon ses marges).

### La Carte : réglages du texte et vins (`supabase/carte_v3.sql`, après v2)
- **Réglages › Mise en forme du texte** : pour chaque ligne (titre, rubriques, noms des plats et vins, prix, descriptions, infos) : police (Georgia, Playfair, Cormorant, Lora, Montserrat, Caveat, machine à écrire), taille 60–160 %, couleur, italique, gras, majuscules. Aperçu en direct téléphone et papier A4. Polices libres (OFL/Apache) hébergées dans `carte/polices/`.
- **Allergènes** : nourriture seulement. Vins : « Contient des sulfites » d'office. Boissons : « Contient » facultatif (la bière contient du gluten).
- **Vins** : catégorie (AOC/AOP, IGP, Vin de France…), appellation, contenance et prix obligatoires ; la fiche ne s'enregistre pas et la carte (ou carte spéciale) ne se publie pas sans eux.

## Mode d'emploi, problèmes signalés et accès de l'équipe

- **Mode d'emploi** (`aide/`, bouton en tête de la page d'accueil et entrée « Mode d'emploi » du menu des applis) : toutes les fiches par appli (`aide/guide.js`), barre de recherche. Sans compte : recherche par mots. Connecté (case « Assistant ») : l'assistant répond en étapes simples à partir des fiches les plus proches, en tenant compte des erreurs techniques récentes de l'appareil (journal local `bistrot-erreurs`, 20 au plus, 3 jours, e-mails et numéros masqués).
- **Problème** : si l'assistant reconnaît que quelque chose ne marche pas (ou via « Un problème ? »), il enregistre le problème avec la cause probable et la solution proposée (`aide_signalements`, `supabase/aide_v1.sql`), l'envoie par e-mail à l'administrateur (gratuit, FormSubmit, activation par un clic la première fois) et déclenche toujours une alerte Schedule « Problème signalé » (cloche + notification du téléphone). Si l'e-mail ne part pas, la notification suffit.
- **Espace gérant › 🛟 Problèmes** : liste à régler / réglés, solution proposée, détails techniques, note, « Réglé », renvoi par e-mail, adresse de l'administrateur (par défaut l'e-mail du compte du gérant) et e-mail de test. Sur iPad et téléphone : bandeau et bouton sur les chiffres clés.
- **Espace gérant › 🔑 Accès équipe** (gérant et administrateurs) : une case par salarié et par appli (Caisse, Espace gérant, Brigade, La Carte, Ma Com', Assistant, Problèmes). Sans changement, chacun garde l'accès de son niveau Schedule. Contrôlé dans la base (`supabase/acces_v1.sql`, fonction `acces_appli`) ; caisse décochée = code refusé. Le gérant a toujours tout ; un administrateur ne change pas ses propres accès ; l'espace gérant ne se donne pas à un simple salarié (niveau Schedule).
- Ordre d'installation : `acces_v1.sql` puis `aide_v1.sql` (ré-exécutables).

## Journal par journée et recherche d'une note (caisse_v25.sql)
- **Espace gérant › 🗒 Journal** : une journée par ouverture de caisse, rangée **Année › Mois › Journée** (arborescence). Chaque journée : ouverture (heure, qui, fond, écart), toutes les notes (filtre), le journal des événements de la journée, la clôture Z. Bouton « Imprimer le journal de la journée ».
- **Retrouver une note** (un client la redemande) : par date, montant approché (±5 %), n°, table, serveur ou plat. Aperçu, puis **duplicata** (ou « repas complet » pour une note de frais) : mention DUPLICATA et ligne au journal, comme sur la caisse. Aussi depuis l'onglet Ventes.
- Lecture seule des données fiscales ; la journée d'un événement est calculée à la lecture (dernière ouverture avant lui ; après sa clôture Z, journée suivante).

## Sauvegarde de chaque journée par e-mail (caisse_v26.sql)
- **Réglages › 💾 Sauvegarde par e-mail** : adresse qui reçoit les copies + « Envoyer automatiquement ». Après chaque clôture Z, un e-mail par journée part dans l'heure : résumé (CA, TVA, règlements, notes, journal), copie exacte en pièce jointe (JSON, empreintes et signatures comprises), notes en tableau (CSV pour Excel) et LISEZMOI. L'empreinte SHA-256 de la copie est dans l'e-mail et au journal sécurisé.
- **Journal › une journée › 📧 Envoyer la copie par e-mail** : pour une journée plus ancienne ou un renvoi.
- Envoi par GitHub Actions (`.github/workflows/sauvegarde-journees.yml`, toutes les heures, gratuit) avec Gmail : secrets `CAISSE_CODE_CONTROLE`, `GMAIL_ADRESSE`, `GMAIL_MOT_DE_PASSE` (les mêmes que le contrôle mensuel). Un échec est retenté jusqu'à 5 fois.
- Sauvegarde en plus des archives fiscales de la caisse, qui restent la référence.

## Version fiscale 16 (caisse_v27.sql, version 16.0)
- **Signature hors de la base** : chaque ticket, événement du journal, clôture, archive et export est signé (ECDSA P-256) par le service Cloudflare `signature-caisse` (`worker/signature-caisse.js`), qui garde seul sa clé privée et refuse de re-signer un numéro.
- **N° de caisse dans l'empreinte** de chaque ticket. **Journal** : versions de l'appli, codes refusés, appareil retiré, vérifications.
- **Contrôle fiscal** (espace gérant) : « Vérifier l'intégrité » → CHAÎNE INTÈGRE ou liste exacte des ruptures ; vérifier un fichier de clé USB ; dossier .zip avec CSV + README_STRUCTURE, scellé avant téléchargement (+ fichier `.sceau.json`).
- Installation du service : voir l'en-tête de `worker/signature-caisse.js`, puis `select caisse_scellement_appairer(...)` dans Supabase.
