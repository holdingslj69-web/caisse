# Architecture et feuille de route

Document de travail : comment la caisse est construite, quels écrans existent, ce qui reste à faire.

## Choix techniques

| Besoin | Choix | Pourquoi |
|---|---|---|
| Front-end | Appli web installable (PWA), HTML + JavaScript modules, sans framework | Rien à compiler, fonctionne sur iPad, téléphone et ordinateur, hébergement gratuit (GitHub Pages) |
| Back-end + API | Fonctions Postgres (RPC Supabase) en `security definer` | Toute la logique sensible (totaux, TVA, tickets, droits) s'exécute dans la base : un terminal ne peut pas tricher |
| Base | Postgres relationnel (Supabase, même projet que Schedule) | Une seule base pour tous les terminaux et l'équipe de Schedule |
| Authentification | Appareil autorisé par code d'appairage + code PIN personnel (celui de la pointeuse) ; compte gérant pour l'espace gérant | Rapide au service, et chaque action est rattachée à une personne |
| Droits | Profils (Administrateur, Directeur, Manager, Serveur) avec droits cochables, vérifiés côté base | Le bouton caché ne suffit pas : la base refuse aussi |
| Multi-terminaux | Toutes les commandes vivent dans la base ; actualisation régulière | Plusieurs iPad et téléphones sur la même salle |
| Multi-établissements | Chaque ligne porte `owner_id` (l'établissement) + règles RLS | Prêt pour plusieurs restaurants sur la même base |
| Données fiscales | Tickets, clôtures et journal numérotés sans trou, chaînés (SHA-256) et signés (HMAC), non modifiables (triggers) ; sceau quotidien horodaté par OpenTimestamps (v16) | Inaltérabilité, sécurisation, conservation, archivage, y compris face au propriétaire de la base |

## Écrans

```
caisse.html — la caisse (iPad, téléphones)
├── Appairage de l'appareil (code à 8 caractères)
├── Équipe : choix du serveur puis code PIN
├── Salle : plan ou liste, salles et terrasse, état des tables, minuteurs
│   ├── 🔔 Prêts : bons terminés en cuisine, « Servi ✓ »            (v11)
│   ├── 🧾 Tickets du jour, duplicatas, avoirs
│   ├── 💶 Tiroir · 📊 Rapport X · 🌙 Fermeture de caisse
│   └── ✏️ Carte · 📦 Stock · 👥 Profils
├── Commande : catégories, produits, note, suites, options, places
│   ├── Envoyer / Réclamer, addition provisoire
│   ├── Remise, offert, annulation (motif + accord d'un responsable)
│   ├── Diviser un article, transférer, réunir des tables
│   └── Encaissement 3 colonnes : note, note partielle + paiements, déjà réglé
└── Verrouillage automatique

cuisine.html — écran cuisine / bar (v11)
├── Appairage de l'appareil
└── Bons par poste : à faire → en préparation → prêt → servi, rappel des servis

index.html — espace gérant (ordinateur ; chiffres clés sur iPad et téléphone)
├── Carte : catégories, produits, prix, TVA, poste, options
├── Plan de salle : salles, tables, décor
├── Ventes : CA, TVA, règlements, meilleures ventes, serveurs, export comptable, clôtures Z
├── Journal des événements, vérification d'intégrité, archive fiscale
└── Réglages : établissement, imprimantes, postes de production, appareils, liaison fidélité
```

## Feuille de route

Phase 1 : caisse opérationnelle (l'essentiel existait déjà en v10)
- [x] Connexion PIN, plan de salle, prise de commande, options, suites
- [x] Additions : remise, offert, annulation tracée, transfert, division
- [x] Encaissement multi-moyens, rendu monnaie, parts égales, par article, montant libre
- [x] Fermeture de caisse et clôtures Z
- [x] **v11** Postes de production configurables et écran cuisine avec avancement
- [ ] Ouverture de caisse : fond de caisse du matin, qui est connecté, chiffres du jour
- [ ] Pourboires, justificatif par e-mail, allergènes sur les lignes
- [ ] Prise de commande hors connexion (file d'attente locale, renvoi sécurisé sans doublon)

Phase 2 : administration
- [ ] Menus et formules, variantes
- [ ] Tableau de bord : comparaison avec les jours précédents, ventes par catégorie
- [ ] Historique des remises et des annulations filtrable par serveur

Phase 3 : gestion avancée (stock simple déjà en v10)
- [ ] Fiches techniques, coût matière, fournisseurs, clients, réservations

Phase 4 : commercialisation
- [ ] Onboarding d'un nouveau restaurant, abonnements, licences
- [ ] Sauvegardes externes, sécurité renforcée
- [ ] Certification ou attestation de conformité (voir ci-dessous)

## Conformité

La caisse applique les conditions d'inaltérabilité, de sécurisation, de conservation et d'archivage (article 286, I, 3° bis du CGI).
**Elle n'est pas certifiée.** Développée par l'exploitant pour son propre restaurant, elle ne peut être justifiée que par un certificat d'organisme accrédité (NF525 ou LNE, BOFiP § 375) ; une attestation individuelle n'est possible que si elle est éditée par une société dont l'activité d'édition de logiciels de caisse est réelle : voir [economie.gouv.fr](https://www.economie.gouv.fr/entreprises/certification-logiciel-caisse)
et le BOFiP (BOI-TVA-DECLA-30-10-30). À valider avec un expert-comptable avant toute commercialisation.

Les bons de production (écran cuisine) sont des données de travail, pas des données fiscales : ils sont purgés après 7 jours.
