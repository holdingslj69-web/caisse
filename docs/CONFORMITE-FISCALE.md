# Caisse du Bistrot — Documentation technique fiscale

Inaltérabilité, sécurisation, conservation et archivage des données d'encaissement
(article 286, I, 3° bis du CGI ; BOI-TVA-DECLA-30-10-30 dans sa version du 25/03/2026).

> **Statut : NON DÉCLARÉ CONFORME.**
> Ce document décrit les mécanismes mis en place. Il ne vaut ni certificat ni attestation.
> Le logiciel ne doit pas être présenté comme conforme tant que les tests, une validation technique indépendante
> et une validation juridique n'ont pas été réalisés, et tant que le justificatif prévu au § 270 du BOFiP
> (certificat d'un organisme accrédité ou attestation individuelle de l'éditeur) n'a pas été obtenu (voir § 9).

Version du logiciel : **Caisse du Bistrot 15.0**. La « racine de version majeure » est **15**. Elle correspond au script
`supabase/caisse_v15.sql` et aux mécanismes décrits ici. Les versions 15.x sont réservées aux évolutions qui ne touchent
ni l'inaltérabilité, ni la sécurisation, ni la conservation, ni l'archivage (BOFiP § 340 et 380). Toute modification
de ces mécanismes donne une nouvelle version majeure (16).

---

## 1. Architecture

| Élément | Rôle |
|---|---|
| Interface de caisse (`caisse.html`, iPad / iPhone) | Prise de commande, encaissement, impressions. **Elle ne peut rien écrire directement dans les tables fiscales.** |
| Espace gérant (`gestion.html`, ordinateur) | Carte, paramètres, rapports, vérification, archives, export. Lecture seule sur les données fiscales. |
| Base PostgreSQL (Supabase) | Toutes les opérations sensibles s'exécutent côté serveur, dans des fonctions `security definer` : création des tickets et des avoirs, journal, clôtures, archives, vérification, export. |
| Sécurité au niveau des lignes (RLS) | Activée sur toutes les tables de la caisse. Chaque établissement ne voit que ses données (`owner_id = mon_etablissement()`). |
| Droits d'accès | Les rôles `anon` et `authenticated` n'ont **aucun** droit d'écriture, de modification ou de suppression sur `caisse_tickets`, `caisse_journal`, `caisse_clotures`, `caisse_archives`, `caisse_fermetures`, `caisse_ouvertures`, `caisse_secrets`, `caisse_compteurs`, `caisse_environnement`. Les appareils de caisse n'ont pas de compte Supabase : ils passent par un jeton d'appareil et le code personnel du serveur (`caisse_ctx`). |

L'heure de chaque opération est celle du **serveur** (`clock_timestamp()`), jamais celle de l'appareil.
Elle est enregistrée en UTC avec la microseconde.

## 2. Données enregistrées (BOFiP § 50)

Chaque justificatif (`caisse_tickets`) enregistre :

- un **numéro continu, sans trou**, par établissement ;
- la date et l'heure (`cree_le`) et la journée d'exploitation (`jour`) ;
- l'**identifiant de la caisse** (`appareil_nom`, nom unique de l'appareil autorisé) ;
- le serveur, la table et les couverts ;
- le détail **ligne par ligne** : libellé, quantité, prix unitaire TTC, total TTC, **total HT de la ligne**, taux de TVA, remise et options. Les totaux HT par ligne existent pour tous les tickets créés depuis la v15 ; avant, ils se recalculent à partir du TTC et du taux ;
- les totaux TTC, HT et TVA, et le détail par taux ;
- les règlements (mode et montant) et la monnaie rendue ;
- pour un avoir : le ticket d'origine, le motif et l'auteur ;
- le total perpétuel (`cumul`, et `cumul_abs` en valeur absolue), le chaînage et la signature.

Les traces des modifications sont dans le **journal des événements techniques (JET)**, `caisse_journal`. On y trouve :
connexions et autorisations, articles annulés avant ou après envoi (avec motif et responsable), remises et offerts, avoirs,
duplicatas, ouvertures du tiroir sans vente, changements de prix, de TVA et des paramètres de l'établissement,
ouvertures et fermetures de caisse, clôtures, archives, exports et vérifications.

## 3. Inaltérabilité (BOFiP § 80 à 120)

**Inaltérabilité logique.** Aucune fonction du logiciel ne permet de modifier ou de supprimer une donnée validée.
Une erreur se corrige par une **opération inverse** : l'avoir.

**Inaltérabilité en base.** Des déclencheurs refusent toute modification (`UPDATE`), toute suppression (`DELETE`) et tout
vidage (`TRUNCATE`) sur :

- les tickets ;
- le journal ;
- les clôtures ;
- les archives ;
- les fermetures et ouvertures de caisse ;
- la clé de signature (`caisse_secrets`) ;
- l'environnement (`caisse_environnement`).

Une fois une ligne de note payée (`caisse_lignes.statut = 'payee'`), ses données fiscales ne peuvent plus changer :
libellé, prix, TVA, quantité, remise, statut, ticket, article, options. La ligne ne peut pas non plus être supprimée.

**Annulation et remboursement (BOFiP § 90).** `caisse_avoir_interne` crée un nouveau ticket de type `avoir` :

- quantités et montants négatifs ;
- **motif obligatoire** ;
- **auteur** (`employe_nom`) ;
- **horodatage** ;
- moyen de remboursement ;
- lien `ticket_origine` vers la vente.

L'avoir est numéroté, chaîné, signé et inscrit au journal. La vente d'origine reste intacte, et un ticket ne peut être
annulé qu'une fois. Il faut le droit « Annuler un ticket payé », réglable par profil.

**Annulation d'un article déjà envoyé en cuisine (avant paiement).** Il faut :

- un motif ;
- l'accord d'un responsable, avec son code personnel, si le profil du serveur ne le permet pas.

Un ticket d'annulation est imprimé pour signature. L'opération est inscrite au journal, avec le serveur, la personne qui a
annulé et celle qui a autorisé.

## 4. Sécurisation (BOFiP § 130 à 150)

**Chaînage.** Chaque enregistrement contient l'empreinte de l'enregistrement précédent de la même chaîne
(`hash_precedent`). Son propre `hash` est le SHA-256 d'un texte canonique qui reprend tous ses champs. Il y a quatre
chaînes indépendantes : tickets, journal, clôtures et archives.

**Signature.** `signature = HMAC-SHA256(hash, clé de l'établissement)`. La clé est générée aléatoirement sur 32 octets
(`caisse_secrets`). Elle n'est lisible par aucun rôle de l'application, et elle ne peut être ni changée ni supprimée.

**Vérification.** La fonction `caisse_verifier()` (espace gérant › Rapports › Vérifier l'intégrité) recalcule toutes les
empreintes et signatures. Elle contrôle aussi :

- la continuité des numéros ;
- les empreintes des archives ;
- la cohérence des compteurs.

Le résultat est inscrit au journal. Une falsification faite directement en base, en contournant les déclencheurs, est
détectée : c'est démontré par les tests (§ 8).

**Mode test (§ 150).** Une base est soit de production, soit de test. Ce choix est gravé et ne peut plus être changé
(`caisse_environnement`). Dans une base de test :

- la caisse affiche en permanence un bandeau « MODE TEST » ;
- chaque document imprimé porte « SIMULATION - TICKET FACTICE » ;
- les archives indiquent `environnement: test`.

La production n'a pas de mode « école ». La formation se fait dans un projet Supabase de test séparé (§ 7).

## 5. Conservation (BOFiP § 155 à 200)

- Toutes les données ligne par ligne sont conservées dans la base. **Il n'y a aucune procédure de purge.**
- Les **clôtures journalières, mensuelles et annuelles** (ou par exercice) sont créées automatiquement, avant le premier
  ticket qui suit la fin de la période. Chaque clôture fige, de façon chaînée et signée :
  - les totaux de la période (par taux de TVA et par moyen de paiement, nombre de tickets et d'avoirs, couverts) ;
  - le **grand total de la période**, compté depuis le début de l'exercice (`grand_total_periode`) ;
  - le **total perpétuel** (`total_perpetuel`), qui n'est jamais remis à zéro, y compris lors d'un changement de version.
- Le mois de début d'exercice se règle dans espace gérant › Réglages. Ce réglage est tracé au journal.
- **Fin de journée à la fermeture du soir** (`caisse_v18.sql`, version 15.1) : quand la fermeture de caisse est
  marquée « Fin de journée », la clôture journalière (Z) est créée tout de suite et imprimée sur le ticket de fermeture.
  Une vente faite après ce Z va sur la journée suivante : un Z figé ne reçoit plus rien. Il ne peut y avoir qu'une fin
  de journée par date, la journée d'exploitation n'a donc jamais plus d'un jour d'avance. Une fermeture « Fin de service »
  (le midi) ne clôture rien. Depuis `caisse_v19.sql`, la fin de journée est refusée tant qu'une table contient des
  articles non encaissés ; les tables restées vides sont libérées et la libération est tracée au journal. Si la caisse n'est pas fermée, la clôture automatique continue de jouer.
- La première ouverture d'une journée est inscrite au journal « Ouverture de la journée », les suivantes « Ouverture du service ».
- Les ouvertures et fermetures de caisse (comptage du tiroir, écarts, remise en banque) sont inaltérables. Leur empreinte
  SHA-256 est inscrite au journal chaîné.

## 6. Archivage (BOFiP § 220 à 260)

- **Archive mensuelle automatique** à chaque clôture mensuelle. Elle contient les données complètes du mois :
  - tickets ligne par ligne ;
  - journal ;
  - clôtures ;
  - fermetures et ouvertures ;
  - identité de l'établissement ;
  - état des chaînes et total perpétuel.
- **Archive annuelle (ou d'exercice)** automatique. C'est le récapitulatif signé des archives mensuelles (numéro,
  période, empreinte, signature) et de la clôture annuelle.
- **Archive de période** à la demande (espace gérant › Rapports › Créer une archive de la période).
- Chaque archive est **figée, horodatée, numérotée, chaînée et signée**. Le texte exact archivé (`contenu`, en JSON
  UTF-8, format ouvert) a une empreinte SHA-256 enregistrée. Toute personne peut la vérifier :
  `sha256sum archive-fiscale-nX-contenu.json` doit donner `empreinte_sha256`.
- Une **notice explicative en français** est jointe à chaque archive (champ `notice`) : description des données, du
  format et de la méthode de vérification.
- Les archives sont conservées dans la caisse (table `caisse_archives`, inaltérable). **Elles doivent aussi être
  téléchargées et gardées 6 ans hors de Supabase** : clé USB, disque externe, stockage distant. Plusieurs supports sont
  recommandés (§ 250).
- **Une sauvegarde Supabase n'est pas un archivage fiscal** (§ 220). Les sauvegardes servent seulement à la reprise
  technique.

## 7. Accès de l'administration et séparation test / production

- **Export complet** : espace gérant › Rapports › « Export pour l'administration fiscale » (`caisse_export_fiscal`). Il
  produit un fichier JSON qui contient :
  - tickets et avoirs ligne par ligne, avec règlements ;
  - journal ;
  - clôtures ;
  - fermetures et ouvertures ;
  - liste des archives et leurs preuves ;
  - catalogue ;
  - identité de l'établissement ;
  - résultat de la vérification d'intégrité ;
  - descriptions des champs et notice ;
  - empreinte SHA-256 de l'export.

  Chaque export est inscrit au journal. Le CSV comptable reste disponible.
- **Séparation des données** : la production et les tests ne partagent jamais la même base.
  - Les tests automatisés refusent de tourner si la base n'est pas déclarée « test ».
  - Le script de tests crée puis détruit une base PostgreSQL jetable.
  - Pour former le personnel ou essayer des réglages, il faut un projet Supabase distinct. Il doit être déclaré
    `test` **avant** l'installation des scripts : `insert into caisse_environnement values (1, 'test')`.
  - Les scripts `demo_bistrot.sql` et `demo_supprimer.sql` ne touchent que la carte et le plan de salle, jamais les
    données fiscales.

## 8. Tests automatisés

`tests/fiscal/lancer.sh` crée une base PostgreSQL de test et installe tous les scripts (v1 → v15) sur un socle qui imite
Supabase. Il exécute ensuite `tests/fiscal/10_inalterabilite.sql`. GitHub Actions les relance à chaque modification des
scripts (`.github/workflows/tests-fiscaux.yml`).

Ce que les tests démontrent (47 contrôles) :

**Les données sont bien enregistrées**
- Numérotation continue, chaînage des tickets, total HT par ligne, identifiant de caisse et horodatage.

**Rien ne peut être réécrit**
- Impossible de modifier un montant, un moyen de paiement ou une date de ticket.
- Impossible de supprimer un ticket ou de vider la table des tickets.

**Les corrections laissent une trace**
- Un avoir a un montant inverse, un motif obligatoire, un auteur, un horodatage et un lien vers la vente.
- La vente annulée reste intacte, une double annulation est refusée et le total perpétuel reste juste.

**Les éléments de sécurité sont verrouillés**
- Le journal, la clé de signature et l'environnement ne peuvent être ni modifiés ni supprimés.

**Clôtures et archives sont figées**
- Clôtures avec grand total et total perpétuel, puis figées.
- Archive mensuelle automatique, empreinte = SHA-256 du contenu, notice jointe.
- Archive annuelle récapitulative, archives chaînées et figées.
- Exercice décalé et changement de paramètre tracé au journal.

**Les lignes payées sont protégées**
- Modification et suppression refusées.

**L'application n'a qu'un accès en lecture**
- Rôle `authenticated` : ni écriture directe, ni modification, ni lecture de la clé, ni création de ticket hors caisse.
- Rôle `anon` : aucune lecture et aucun export.

**Les falsifications sont détectées**
- Un ticket modifié directement en base, déclencheurs désactivés, est signalé par la vérification.

**L'export est complet**
- Toutes les sections sont présentes.

Lancer les tests en local (PostgreSQL 16 installé) : `BASE_TEST=caisse_tests_fiscaux bash tests/fiscal/lancer.sh`.

## 9. Limites connues et points à faire valider

1. **Administrateur de la base.** Une personne qui a les droits d'administration du projet Supabase peut désactiver les
   déclencheurs. La modification reste **détectée** par le chaînage et les signatures (§ 100, « inaltérabilité de bas
   niveau »). En revanche, cette même personne peut lire la clé HMAC dans la base. Elle pourrait donc, en théorie,
   recalculer une chaîne entière. Parades en place : archives mensuelles téléchargées et conservées hors de la base,
   empreintes imprimées sur les tickets, clôtures chaînées. **Amélioration recommandée avant certification** : signature
   asymétrique avec une clé privée hors de la base (boîtier ou service de signature), et/ou dépôt périodique des
   empreintes des clôtures chez un tiers horodateur.
2. **Hors connexion.** Sans réseau, la caisse garde seulement les articles en attente sur l'appareil. **Aucun paiement
   n'est enregistré hors ligne** : l'encaissement exige le serveur.
3. **Identifiant de caisse.** Il s'agit du nom de l'appareil autorisé. Il faut des noms uniques et stables (ex. « Caisse
   1 - iPad maître »).
4. **Clôture par exercice.** Changer le mois de début d'exercice en cours d'année peut créer une période annuelle courte.
   À faire seulement en accord avec l'expert-comptable.
5. **Justificatif (BOFiP § 270 à 390).** Depuis le 21 février 2026, la preuve est soit un certificat d'un organisme
   accrédité, soit une attestation individuelle de l'éditeur (modèle BOI-LETTRE-000242). **Attention au § 375** : quand
   le logiciel est développé par l'assujetti pour ses propres besoins, seul le **certificat d'un organisme accrédité**
   est admis. Seule exception : l'assujetti a réellement une activité d'édition de logiciels de caisse. Il faut donc
   faire trancher avec l'avocat et l'expert-comptable qui est « l'éditeur » au sens du § 300, et quelle preuve
   s'applique, avant toute mise en service avec de vrais clients.
6. **Validation.** Avant mise en production :
   - faire relire cette documentation et les scripts par un spécialiste indépendant ;
   - lancer les tests sur la version exacte déployée ;
   - obtenir le justificatif du § 270.

## 10. Exploitation courante

- **Chaque mois** : espace gérant › Rapports › Archives conservées. Télécharger l'archive du mois écoulé et la copier sur
  au moins deux supports.
- **Chaque trimestre** : lancer « Vérifier l'intégrité » et garder le résultat.
- **Chaque changement des scripts** : relancer les tests et mettre à jour le numéro de version. Si les mécanismes de ce
  document changent, passer à une version majeure.

## 11. Attestation individuelle (espace gérant › Attestation, administrateur uniquement)

L'onglet remplit le modèle BOI-LETTRE-000242 (volets 1 et 2) avec les réglages et la **version en service** (`CONFIG.version`) :
à chaque mise à jour, la version de l'attestation suit. Le document reste un **PROJET** (filigrane + bandeau) tant que :
les tests fiscaux GitHub de la dernière version ne sont pas réussis ; l'éditeur et l'utilisateur sont la même société sans activité
réelle d'édition de logiciels de caisse (BOFiP § 375) ; la validation juridique et technique n'est pas confirmée ; une rubrique
obligatoire manque. Chaque génération est inscrite au journal sécurisé (version, empreinte SHA-256 du document, projet ou non).
Un changement de version majeure (16) exige une nouvelle attestation signée.

## 12. Contrôle fiscal mensuel automatique

Le 2 de chaque mois, GitHub Actions (`.github/workflows/controle-mensuel.yml`, gratuit) :

1. relance les tests fiscaux dans une base de **test** jetable ;
2. contrôle les **données réelles** avec un code secret (`caisse_controle_mensuel`) :
   - chaînes, signatures et numérotation ;
   - base déclarée « production » ;
   - **verrous d'inaltérabilité toujours actifs** (une désactivation est signalée) ;
   - aucun droit d'écriture pour l'application ;
   - RLS activée partout ;
   - clôtures journalières et mensuelle du mois écoulé ;
   - archive mensuelle figée et intègre ;
   - avoirs motivés ;
   - total perpétuel cohérent ;
   - clé de signature présente ;
   - adresse e-mail renseignée ;
3. envoie un **résumé détaillé** à l'e-mail de l'établissement (espace gérant › Réglages), avec l'**archive du mois en pièce
   jointe**. L'envoi est tracé (`caisse_archives_envois`, journal) ;
4. écrit dans `controles/AAAA-MM.md` le seul résultat des tests, sans aucune donnée de l'établissement, puisque le dépôt est
   public. Ce fichier garde aussi le dépôt actif : GitHub suspend les tâches planifiées après 60 jours sans activité.

Le contrôle est inscrit au journal sécurisé. Secrets GitHub nécessaires :

- `CAISSE_CODE_CONTROLE`, créé dans le SQL Editor avec `select caisse_controle_nouveau_code();` ;
- `GMAIL_ADRESSE` et `GMAIL_MOT_DE_PASSE`, le mot de passe d'application d'un compte Gmail dédié, avec la validation en deux
  étapes.

Ce contrôle ne vaut ni certification ni attestation.

## 13. Dossier pour un contrôle fiscal (`caisse_v22.sql`, version 15.12)

Un seul téléchargement rassemble ce qu'un contrôleur peut demander sur la caisse : un fichier `.zip` qui contient
`LISEZ-MOI.txt` (explications en français), `1-export-complet.json` (même contenu que l'export fiscal, période au choix,
par défaut depuis la première vente), `2-verification-integrite.json`, **toutes** les archives fiscales (archive complète
et texte exact archivé, vérifiable par `sha256sum`) et `empreintes-sha256.txt`.

- **Où** : espace gérant › onglet « Contrôle fiscal » (ordinateur), bouton « Contrôle fiscal » sur l'écran des chiffres
  (iPad, téléphone), et caisse › menu ☰ › « Contrôle fiscal ».
- **Qui** : le gérant et les administrateurs ; les autres profils seulement si le droit **« Contrôle fiscal »**
  (`controle_fiscal`) est coché dans caisse › Profils et droits. Par défaut : administrateur et directeur.
  Dans l'espace gérant, un manager doit avoir ce droit (lien `employees.user_id`).
- **Trace** : chaque dossier est inscrit au journal sécurisé (`dossier_controle`), avec la période, le nombre d'archives,
  l'auteur, l'appareil et l'empreinte SHA-256 du dossier.
- Fonctions : `caisse_dossier_controle(date, date)` (espace gérant), `caisse_dossier_controle_caisse(jeton, op, date, date)`
  (caisse), `caisse_dossier_infos()` ; fonctions internes `caisse_export_contenu` et `caisse_dossier_interne`, inaccessibles
  aux rôles de l'application. Lecture seule : aucun mécanisme d'inaltérabilité, de sécurisation, de conservation ou
  d'archivage n'est modifié.
- Le dossier n'inclut pas cette documentation ni de justificatif (§ 9.5) : ils se fournissent à part.

## 14. Copie de chaque journée par e-mail (`caisse_v26.sql`, version 15.25)

Après chaque clôture journalière (Z), une copie complète de la journée peut être envoyée à une adresse choisie par le
gérant : ouvertures, tickets et avoirs ligne par ligne (avec `hash_precedent`, `hash`, `signature`), journal de la journée
et clôture Z. L'empreinte SHA-256 du fichier envoyé est inscrite au journal chaîné (`sauvegarde_envoyee`).
Ce n'est **pas** l'archivage fiscal (§ 6) : c'est un support de sauvegarde supplémentaire. Les données fiscales ne sont
que lues ; seuls la file d'envoi (`caisse_sauvegardes`) et le journal reçoivent des écritures.
