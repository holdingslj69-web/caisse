# Caisse du Bistrot

Logiciel de caisse maison du Bistrot, sur le modèle de L'Addition : appli web installable (PWA), 100 % gratuite, reliée à Schedule (même équipe, mêmes codes).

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
1. **Base** : dans Supabase (projet de Schedule) › SQL Editor, exécuter `supabase/caisse_v1.sql` puis `supabase/caisse_v2.sql`. Schedule doit être à jour (v15).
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
- Liens à venir : Les Fidèles du Bistrot (scan de la carte client, points), Brigade (coût matière des ventes), Ma Com'.

## Nouveautés v3 à v5

- **v3** : numéros de place (option dans Réglages), bons cuisine et additions par place.
- **v4** : diviser un article en N parts (nombre libre), addition séparée sur une sélection d'articles.
- **v5** : liaison avec **Les Fidèles du Bistrot** — scan de la carte client (caméra ou code), points crédités à l'encaissement et retirés en cas d'avoir, café de l'abonnement et cadeaux fidélité offerts sur la note.
  - Scripts : `supabase/caisse_v5.sql` (projet caisse/Schedule) et `supabase/fidelite_pont_caisse.sql` (projet fidélité).
  - Liaison : Espace gérant › Réglages › « Liaison Les Fidèles du Bistrot » (clé publique + code obtenu par `select pont_caisse_nouveau_code();`). Aucune clé n'est stockée dans ce dépôt.
- Écrans façon L'Addition : salle en plan ou en liste avec recherche par numéro, prise de commande avec colonne d'actions, suites « Direct / Suite 1 / Suite 2 », tuiles colorées avec compteur, catégories à droite, encaissement par suggestions (le restant, une part, montant libre, sélection de produits).
