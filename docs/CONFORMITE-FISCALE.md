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

**Signature.** Double depuis la version fiscale 16 (`caisse_v27.sql`) :
- `signature = HMAC-SHA256(hash, clé de l'établissement)`. La clé est générée aléatoirement sur 32 octets
  (`caisse_secrets`). Elle n'est lisible par aucun rôle de l'application, et elle ne peut être ni changée ni supprimée.
- **sceau ECDSA P-256 / SHA-256** fait par un service de signature **extérieur à la base** (voir § 15) : la clé privée n'est
  jamais dans Supabase et le service refuse de signer deux fois un même numéro.

**Vérification.** La fonction `caisse_verifier()` (espace gérant › Rapports › Vérifier l'intégrité) recalcule toutes les
empreintes et signatures. Elle contrôle aussi :

- la continuité des numéros ;
- les empreintes des archives ;
- la cohérence des compteurs.

Le résultat est inscrit au journal. Une falsification faite directement en base, en contournant les déclencheurs, est
détectée : c'est démontré par les tests (§ 8).

**Mode formation / test (§ 150).** Une base est soit de production, soit de formation (test). Ce choix est gravé et ne
peut plus être changé (`caisse_environnement`) : il n'existe donc **aucun basculement** production ↔ formation dans une même
base, et les tickets de formation ne peuvent jamais entrer dans les totaux fiscaux. Dans une base de formation :

- la caisse affiche en permanence un bandeau « MODE FORMATION » ;
- chaque document imprimé porte « FORMATION - NON VALABLE » ;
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
   déclencheurs et lire la clé HMAC. Depuis la version fiscale 16, elle ne peut plus réécrire le passé sans être détectée :
   chaque enregistrement est signé (ECDSA) par un service extérieur qui garde sa propre copie des empreintes et refuse de
   re-signer un numéro (§ 15). Fenêtre résiduelle : un enregistrement pas encore signé (quelques secondes, au plus une minute
   si le service est momentanément injoignable ; un retard de plus d'une heure est signalé comme anomalie). Le service de
   signature et la base doivent rester sous deux comptes distincts (Cloudflare et Supabase) ; idéalement, le compte
   Cloudflare est tenu par une autre personne que l'administrateur de Supabase.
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

## 15. Version fiscale 16 (`caisse_v27.sql`, version 16.0) — schéma et empreintes

### 15.1 Tables fiscales (toutes : RLS, aucun droit d'écriture pour l'application, `UPDATE` / `DELETE` / `TRUNCATE` refusés par déclencheur)

| Table | Rôle | Colonnes principales |
|---|---|---|
| `caisse_tickets` | Justificatifs (ventes et avoirs) ; lignes, paiements et TVA y sont enregistrés en JSON (`lignes`, `reglements`, `detail_tva`) | `numero` (continu par établissement), `type`, `format`, `jour`, `cree_le`, `appareil_nom` (n° de caisse), `employe_nom`, `table_nom`, `couverts`, `total_ht`, `total_tva`, `total_ttc`, `rendu`, `ticket_origine`, `motif`, `cumul` (grand total perpétuel), `cumul_abs`, `hash_precedent`, `hash`, `signature` |
| `caisse_journal` | Journal des événements techniques (JET) | `numero`, `cree_le`, `code`, `libelle`, `employe_nom`, `appareil_nom`, `donnees`, `hash_precedent`, `hash`, `signature` |
| `caisse_clotures` | Clôtures jour / mois / année | `numero`, `type`, `debut`, `fin`, `cree_le`, `totaux` (HT, TVA par taux, TTC, règlements, `grand_total_periode`, `total_perpetuel`), `cumul`, `cumul_abs`, `hash_precedent`, `hash`, `signature` |
| `caisse_archives` | Archives figées | `numero`, `type`, `debut`, `fin`, `cree_le`, `contenu`, `empreinte` (= SHA-256 de `contenu`), `hash_precedent`, `hash`, `signature` |
| `caisse_exports` | Exports scellés (dossier pour clé USB) | `numero`, `cree_le`, `nom`, `empreinte` (SHA-256 du .zip), `fichiers`, `debut`, `fin`, `genere_par`, `appareil_nom`, `archive_hash` (lien à la dernière archive), `hash_precedent`, `hash`, `signature` |
| `caisse_sceaux` | Signatures ECDSA reçues du service | `chaine`, `numero`, `hash`, `signature` (DER base64), `cle_id`, `scelle_le` ; unique (établissement, chaîne, numéro) |
| `caisse_cles_publiques` | Clés publiques du service | `cle_id`, `algorithme`, `pem` |
| `caisse_ouvertures`, `caisse_fermetures` | Comptages de caisse | inaltérables, empreinte au journal |
| `caisse_versions_vues` | Versions de l'application vues par appareil | inaltérable |

### 15.2 Champs concaténés (séparateur `|`, puis SHA-256 en hexadécimal)

- **Ticket, format 2** (tous les tickets créés depuis la v27) :
  `TICKET2|établissement|numero|type|cree_le|jour|appareil_nom|employe_nom|table_nom|couverts|lignes|total_ttc|total_ht|total_tva|detail_tva|reglements|rendu|ticket_origine|motif|cumul|cumul_abs|hash_precedent`
- **Ticket, format 1** (avant la v27, inchangé) : le même sans `appareil_nom`, préfixe `TICKET`.
- **Journal** : `JET|établissement|numero|cree_le|code|libelle|employe_nom|appareil_nom|donnees|hash_precedent`
- **Clôture** : `CLOTURE|établissement|numero|type|debut|fin|cree_le|totaux|cumul|cumul_abs|hash_precedent` (le grand total perpétuel est dans `cumul` et dans `totaux`).
- **Archive** : `ARCHIVE|établissement|numero|type|debut|fin|cree_le|empreinte|hash_precedent`
- **Export** : `EXPORT|établissement|numero|cree_le|nom|empreinte|fichiers|debut|fin|genere_par|appareil_nom|archive_hash|hash_precedent`

`cree_le` est écrit `AAAA-MM-JJTHH:MI:SS.ffffffZ` (UTC, heure du serveur). Les champs JSON sont pris tels qu'enregistrés.
Le montant HT, la TVA par taux (`detail_tva`), le TTC, les moyens de paiement (`reglements`), le numéro de caisse et le hash
du ticket précédent font donc tous partie de l'empreinte.

### 15.3 Signature asymétrique hors base

- Service : Worker Cloudflare `signature-caisse` (`worker/signature-caisse.js`) avec sa base D1 (gratuits).
- Il crée lui-même sa paire de clés **ECDSA P-256** ; la clé privée ne quitte jamais le service.
- Texte signé : `CAISSE-SCEAU|v1|établissement|chaîne|numéro|hash` (SHA-256). Signature au format DER (openssl).
- Registre du service : (établissement, chaîne, numéro) → hash, signature. Il **refuse** :
  un numéro déjà signé avec une autre empreinte ; un numéro dont le précédent n'est pas signé ; un `hash_precedent` qui ne
  correspond pas au hash signé du précédent ; toute demande sans le secret d'appairage (créé par le service, une fois).
- La base envoie les enregistrements à signer après chaque ticket, clôture, archive ou export, et toutes les minutes
  (`pg_net`, asynchrone : un service injoignable ne bloque jamais un encaissement). Les sceaux reviennent par
  `caisse_sceaux_enregistrer`, qui refuse un sceau dont l'empreinte ne correspond pas à celle de la caisse (inscrit au journal).
- Vérification : `caisse_verifier()` contrôle chaînes, HMAC et cohérence des sceaux ; l'espace gérant vérifie ensuite chaque
  signature ECDSA avec la clé publique (WebCrypto). Résultat : **CHAÎNE INTÈGRE**, ou la liste des enregistrements en
  rupture avec chaîne, numéro et identifiant. Le résultat est inscrit au journal (`verification`, `verification_ecdsa`,
  `verification_echec`).

### 15.4 Journal technique enrichi

Nouveaux événements : `version` (nouvelle version de l'application en service sur un appareil, avec la précédente),
`code_refuse` et `acces_bloque` (code personnel faux, blocage après 5 erreurs), `acces_refuse` (appareil retiré),
`scellement_appaire`, `sceau_refuse`, `export_scelle`, `fichier_verifie` / `fichier_inconnu` (fichier de clé USB contrôlé),
`verification_echec`, `verification_ecdsa`, `sauvegarde_envoyee`.

### 15.5 Export pour clé USB

Le dossier (.zip) contient JSON **et CSV** (tickets, lignes, paiements, TVA, clôtures, TVA des clôtures, journal, ouvertures,
fermetures, archives, exports, sceaux), la clé publique, `README_STRUCTURE.txt` (chaque colonne, calcul des empreintes,
vérification openssl), `LISEZ-MOI.txt` et `empreintes-sha256.txt`. Avant le téléchargement, le .zip entier est haché
(SHA-256) et scellé : enregistrement `caisse_exports` chaîné au précédent export, lié à la dernière archive, signé HMAC et
ECDSA, inscrit au journal. Le sceau est téléchargé à côté : `<nom>.zip.sceau.json`.
L'espace gérant › Contrôle fiscal vérifie un fichier de clé USB en comparant son empreinte à celles scellées.

### 15.6 Tests

`tests/fiscal/24_version_fiscale_16.sql` (22 contrôles) et `tests/fiscal/scellement.mjs` (12 contrôles de bout en bout avec
le vrai code du service et une vraie cryptographie ECDSA, vérifiée aussi avec openssl), lancés par GitHub Actions.

### 15.7 Mise en service réelle

Avant d'encaisser de vrais clients : repartir d'une base **neuve** (nouveau projet Supabase déclaré `production`, scripts
v1 → v27, appairage avec un service de signature neuf), sans aucune donnée d'essai. Les bases d'essai ne servent qu'à la
formation.

## 16. Script `caisse_v32.sql` (application 16.47) — effets sur les points fiscaux

Aucun calcul d'empreinte, format de ticket, numérotation, chaînage ou signature n'est modifié ; aucune donnée enregistrée n'est touchée.

- **Heure des tickets** : prise une fois le verrou des compteurs obtenu, l'ordre des heures suit donc toujours l'ordre des numéros.
- **Clôtures** : mêmes clôtures, calculées sans relire tout l'historique ; un travail de nuit (`caisse_nuit`) clôture les périodes terminées et vérifie toutes les chaînes (résultat repris par le contrôle mensuel, anomalie inscrite au journal).
- **Journée d'exploitation** : un service encore actif après l'heure de bascule reste sur sa journée, au plus 2 h ; l'heure de bascule ne se change plus pendant un service.
- **Avoirs** : possibles sur une partie du ticket (`ligne_origine` dans les lignes de l'avoir), jamais au-delà des quantités vendues ; remboursement par les moyens de paiement d'origine, inscrits au journal ; vente jamais payée : aucune sortie d'argent.
- **Titre-restaurant papier supérieur à la note** : la vente reste au montant dû, la différence figure dans le règlement (`trop_percu`) et dans le montant attendu à la fermeture. Son traitement comptable est à valider avec l'expert-comptable.
- **Journal, événements ajoutés** : `suppression_article`, `fermeture_oubliee`, `especes_1000`.
- **Dossier de contrôle** : mêmes fichiers, lus par morceaux ; les bornes (dernier ticket, dernier événement) sont fixées au début du téléchargement. `empreinte_export_sha256` n'est plus dans le JSON : l'empreinte du fichier est dans `empreintes-sha256.txt` et au journal.
- **Limite connue** : l'effacement des derniers tickets avec recalcul des compteurs, par quelqu'un qui a tous les droits sur la base, n'est détecté que grâce au service de signature extérieur (§ 15.3). Il doit donc rester en service.
