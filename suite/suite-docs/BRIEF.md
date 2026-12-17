# Brief : la suite pour restaurateurs

Une seule appli web (PWA), **39 € HT/mois par établissement, tous modules inclus**.

## Accueil

- Chiffres du jour : CA, masse salariale / CA, food cost, note Google.
- **À valider** : les propositions de l'IA, validées en un geste.
- **Remontées automatiques de la nuit**.
- **L'assistant vous propose**.

## Onglets du bandeau (dans cet ordre)

Accueil · Caisse · Planning · Factures · Stock · Commandes · Cave · Hygiène · Réservations · La Carte · Devis · Les Fidèles · Ma Com' · Avis · Compta · Réglages

## Principes

1. Interface identique à Schedule (voir `DESIGN.md`).
2. Remontées automatiques d'abord.
3. Bouton **« Ajouter par photo »** (facture, étiquette de vin, étiquette produit lot/DLC, ticket Z, bon de livraison, carte papier, contrat) : l'IA remplit les champs, **affichés en bleu jusqu'à validation**.
4. L'IA propose, l'humain valide, sauf ce qui est autorisé dans Réglages > Assistant IA.
5. Réglages complets : Établissement, Fonctions activées (une fonction coupée disparaît des onglets), Équipe et droits, Connexions (caisse, Google, réseaux, adresse e-mail des factures, cabinet comptable), Assistant IA (ton, signature, ce qu'il fait seul), Alertes, Abonnement et données (export, suppression).

## Modules

| Module | Contenu |
| --- | --- |
| Planning | plannings, congés, pointage tablette, alertes HCR, planning proposé par l'IA |
| Factures | lecture par e-mail ou photo, hausses de prix, rapprochement commande |
| Stock | déstockage par fiches techniques, inventaire par zone, seuils |
| Commandes | bon proposé selon stock et ventes, validation, contrôle livraison |
| Cave | photo d'étiquette, emplacements, prix conseillé par coefficient, vin au verre |
| Hygiène HACCP | températures, nettoyage, réception, étiquettes DLC, traçabilité / rappel de lot, non-conformités, registre et « mode contrôle sanitaire » |
| Réservations | carnet, lien sans commission, plan de salle, garantie carte, allergies vers la cuisine |
| La Carte | food / vins / softs, 14 allergènes, origine des viandes, QR code, marge par plat, traductions IA |
| Devis et événements | devis depuis la carte, acompte ou arrhes, TVA 10/20 % |
| Les Fidèles | carte Apple/Google Wallet, points depuis la caisse, cartes cadeaux, campagnes avec consentement |
| Ma Com' | publications proposées par l'IA, loi Évin |
| Avis | réponses IA validées, demandes d'avis à tous les clients, aucun faux avis |
| Compta | envoi mensuel au cabinet, trésorerie 30/60/90 j |

## Caisse

Réutiliser la caisse existante (tickets signés, journal, appareils appairés, code salarié). Elle alimente tout :
CA en direct (Accueil, Planning), déstockage (Stock, Cave), points (Fidèles), table libérée (Réservations, acompte déduit), demande d'avis, clôture Z et TVA (Compta) ; la carte publiée met à jour ses articles et prix.

**Obligation** : depuis le 1er septembre 2026, une caisse doit être certifiée NF525 (AFNOR) ou LNE. Tant que ce n'est pas fait, l'onglet affiche **« En test »** et ne sert pas à encaisser de vraies ventes.
Un restaurant qui garde sa caisse : connecteur Chift (interface prévue) ou photo du ticket Z / import de fichier.

## Technique

- Supabase (région UE à vérifier) + Cloudflare Pages.
- Multi-établissements : `organisation_id` et `etablissement_id` partout, RLS sur toutes les tables, tests automatiques prouvant qu'un établissement ne voit jamais les données d'un autre.
- Une table = un module propriétaire ; table `evenements` pour les échanges entre modules ; `modules_actifs` ; suppressions logiques (`supprime_le`) + `journal_audit`.
- Socle : organisations, etablissements, membres (gérant / directeur / manager / salarié), permissions, modules_actifs, abonnements, salaries, fournisseurs, articles (catalogue unique, un vin = article type vin + table vins), unites, clients, ventes, documents, evenements, journal_audit, notifications, indicateurs.
- IA : API Claude appelée **uniquement** depuis une fonction serveur Supabase.
- Données du Bistrot = premier établissement, **via une copie, pas la prod**.
- RGPD : pas de biométrie ni de géolocalisation au pointage ; justificatifs d'absence sans diagnostic, accès gérant seul ; export et suppression des données ; pages légales provisoires marquées « À FAIRE VALIDER ».

## Garde-fous du chantier

Nouvelle branche git ; aucune appli existante supprimée ni déplacée ; rien déployé en production ; base Supabase de production non modifiée (migrations préparées, non appliquées) ; Stripe en mode test uniquement ; aucune clé secrète dans le navigateur ni dans git.

## Ordre

1. Inventaire + plan technique · 2. Socle (comptes, établissements, droits, RLS + tests, coquille) · 3. Planning · 4. Caisse en mode test · 5. Achats (Factures, Stock, Commandes, Compta), Cave + Carte, Hygiène + Réservations, Ma Com' + Avis + Fidèles, Devis. Après chaque étape : tests, vérification téléphone / tablette / ordinateur, commit.

Le cahier des charges détaillé d'origine est dans `PLAN-PRODUIT.md` ; la maquette cliquable de référence dans `maquette-reference.html`.
