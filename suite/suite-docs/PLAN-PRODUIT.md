# Plan de la suite d’applis pour restaurateurs

Dec 16, 2026 · @yannis

## Vision

Une seule appli web (PWA), un seul compte, une seule base de données : tout est vendu en un seul pack à 39 € HT/mois par établissement. Le but : que le restaurateur se concentre sur ses clients, sa cuisine et son service, et que le reste se fasse seul ou en un geste.

- **Porte d’entrée** : en se connectant, le client arrive sur son tableau de bord. Il y voit les chiffres qu’il a choisis et un menu pour passer d’un module à l’autre.
- **Tout est inclus** : un seul prix pour tous les modules. Le client active ceux qu’il veut utiliser, sans rien payer de plus.
- **Caisse intégrée ou caisse existante** : la caisse maison (Caisse, Caisse · Gestion, Écran cuisine) fait partie de la suite et nourrit tous les modules en direct. Un restaurant qui garde sa caisse est connecté chaque nuit ; à défaut, une photo du ticket Z ou un fichier suffit (voir Automatisation).
- **Socle commun** : comptes, établissements, droits, salariés, fournisseurs, articles et abonnements sont saisis une seule fois et servent à tous les modules.
- **Vendu dans les règles** : chaque module est conçu dès le départ pour respecter le droit français (voir la section Conformité).

## Modules

La suite compte un socle et 14 modules, tous inclus dans le prix unique (Caisse, Hygiène et Réservations s’ajoutent aux 11 du tableau, voir plus bas). Brigade est scindé en deux (factures d’un côté, stock de l’autre), et la communication est séparée des avis.

| Module | Rôle |
| --- | --- |
| Tableau de bord (socle) | Page d’accueil : chiffres du jour (CA, masse salariale face au CA, food cost), alertes, menu des modules, réglages, droits, abonnement |
| Schedule | Plannings uniquement : création et envoi aux équipes, demandes de congés et d’absences, pointage sur tablette, alertes repos et durées maximales |
| Brigade (achats) | Factures fournisseurs, contrôle des prix et des hausses, mercuriale, fiches techniques, food cost |
| Stock | Articles, inventaires, mouvements (entrées, sorties, pertes, casse), seuils d’alerte, valorisation |
| Cave | Cave à vin autonome : références, millésimes, emplacements, allocations, valorisation, prix de vente conseillé |
| Commandes | Bons de commande aux fournisseurs, suggestions selon les seuils, réception et écarts |
| La Carte | Cartes food, vins et softs, menus, QR code, impression, allergènes, origine des viandes |
| Ma Com’ | Publication sur Instagram, TikTok, Facebook et fiche Google : calendrier, visuels, textes |
| Avis | Collecte et réponse aux avis (Google, TripAdvisor…), demandes d’avis, statistiques |
| Les Fidèles | Programme de fidélité, abonnement café, espace client, campagnes |
| Compta | Envoi propre au cabinet : pièces d’achat et de vente, variables de paie, exports, réception des factures électroniques |
| Devis & Événements | Devis groupes et privatisations, acomptes, factures, déroulé de l’événement |

**Rangement dans le menu**, en 4 familles : Équipe (Schedule) · Achats & stock (Brigade, Stock, Cave, Commandes) · Salle & clients (La Carte, Les Fidèles, Devis & Événements) · Visibilité (Ma Com’, Avis) · plus Compta, à part.

## Principes d’interface

Toute la suite reprend l’interface de l’appli Bistrot : bandeau couleur vin avec les onglets du module, ligne de chiffres clés juste dessous, grands boutons (44 px minimum), fiches qui s’ouvrent en panneau par le bas, polices Barlow et Barlow Condensed, mode sombre, et le même confort au téléphone, à la tablette et à l’ordinateur.

- **La photo d’abord** : chaque saisie a son bouton appareil photo (facture, ticket Z, bon de livraison, étiquette de vin, carte papier, contrat). L’IA remplit les champs, l’utilisateur corrige si besoin.
- **L’IA propose, l’humain valide** : planning, commandes, réponses aux avis, publications, prix de vente et devis arrivent tout prêts dans « À valider ».
- **Tout se règle** : chaque automatisme a ses réglages (seuils, ton, horaires, validation obligatoire ou non) pour coller au restaurant.

## Fonctionnalités par module

Pour chaque module, on reprend ce que les meilleurs outils du marché font bien et on évite ce que leurs utilisateurs leur reprochent.

| Module | Ce qu’on reprend | Ce qu’on évite | Automatique, photo et IA | Réglages |
| --- | --- | --- | --- | --- |
| Schedule (Combo, Skello) | Alertes convention HCR, ratio masse salariale / CA du jour, badgeuse comparée au prévu, pause d’abonnement pour les saisonniers | Planning non modifiable depuis le téléphone, pointeuse et paie facturées en plus, ratio décalé de 24 h | Planning de la semaine proposé d’après la semaine type, les congés et le CA prévu ; contrat photographié qui remplit la fiche salarié | Semaine type, postes, couleurs, règles de repos, arrondi du pointage, délai de prévenance |
| Factures (Koust, Melba, Dext) | Lecture des factures, alerte de hausse de prix, rapprochement avec la commande et la livraison | Quota de factures lues par mois, prix qui grimpe module par module | Facture transférée par e-mail ou photographiée, lignes lues par l’IA et reliées au catalogue | Adresse e-mail dédiée, écart de prix toléré, catégories comptables |
| Stock (Koust, Inpulse, Apicbase) | Écart entre stock théorique et réel, fiches techniques avec allergènes, comptage au téléphone | Mise en place en plusieurs semaines, offres réservées aux groupes | Stock déduit des ventes, inventaire par zone dans l’ordre des étagères, photo d’étagère pour pré-remplir | Zones et ordre de comptage, unités, seuils par produit, rythme des inventaires |
| Cave (BinWise) | Scan d’étiquette qui remplit domaine, appellation et millésime ; carte des vins reliée au stock ; coût au verre et à la bouteille | Outils en anglais, prix en dollars, caisses américaines seulement | Photo de l’étiquette lue par l’IA, sortie à chaque vente, prix de vente proposé selon le coefficient | Coefficients par couleur ou appellation, emplacements, vins au verre |
| Commandes (Choco, Yokitup) | Commande en trois gestes, tous les fournisseurs au même endroit, contrôle à la livraison et manquants signalés | Commandes réservées à l’offre payante, aucune quantité suggérée | Bon proposé d’après le stock, les ventes prévues et les jours de livraison ; envoi par e-mail ou SMS au fournisseur | Fournisseurs, jours et heures limites, franco, validation obligatoire |
| La Carte (menus numériques) | QR code mis à jour en temps réel, allergènes par plat, traduction | Carte qui ignore le coût des plats | Carte papier photographiée qui crée la carte ; descriptions et traductions rédigées par l’IA ; marge par plat | Rubriques, langues, mentions (fait maison, origine), modèles d’impression |
| Ma Com’ (Malou) | Publications Instagram, Facebook, TikTok et Google rédigées par l’IA, calendrier, charte du restaurant | Abonnements élevés, outils pensés pour les chaînes | Publication proposée à chaque nouvelle carte, plat du jour ou événement ; photo du plat légendée | Ton, réseaux connectés, jours de publication, garde-fous loi Évin |
| Avis (Malou, Guest Suite, Reviewflowz) | Réponses IA dans le ton du restaurant, sujets sensibles signalés, demande d’avis après le repas, analyse des thèmes | Contrats d’un an difficiles à résilier, réponse IA réservée aux offres chères | Brouillon de réponse pour chaque avis, résumé mensuel des points forts et faibles | Ton, signature, mots à éviter ; validation obligatoire par défaut |
| Les Fidèles (FidWallet, Zerosix) | Carte dans Apple Wallet ou Google Wallet sans appli, compatible espèces, relance des clients absents | Frais de mise en service, SMS facturés à l’envoi, base clients liée à la caisse | Points crédités depuis la caisse, campagnes proposées par l’IA (anniversaire, client perdu de vue) | Règle des points, récompenses, consentements, rythme des envois |
| Devis et événements (Perfect Venue, Tripleseat) | Devis envoyé en quelques clics, fiche de fonction générée automatiquement, agenda partagé, relances | Outils américains sans TVA française ni choix acompte ou arrhes | Demande reçue par e-mail lue par l’IA, qui prépare le devis depuis la carte ; besoins envoyés au planning et aux commandes | Formules groupes, conditions d’annulation, acompte ou arrhes, modèles |
| Compta (Dext, Pennylane) | Lecture des justificatifs, catégorisation automatique, envoi au cabinet | Double saisie entre plusieurs outils | Envoi mensuel automatique des ventes, achats, factures de vente et variables de paie ; pièces manquantes signalées | E-mail du cabinet, format d’export, plan comptable, jour d’envoi |

## Réglages

Une vraie section Réglages, dans le socle, permet à chaque restaurant de personnaliser la suite.

- **Établissement** : nom, logo, adresse, horaires, services, jours de fermeture, taux de TVA.
- **Équipe et droits** : rôles, ce que chacun voit et peut valider.
- **Connexions** : caisse, fiche Google, réseaux sociaux, adresse de réception des factures, cabinet comptable.
- **Assistant IA** : ton du restaurant, signature, ce qu’il peut faire seul et ce qu’il doit faire valider.
- **Alertes** : quoi, à qui, par notification, e-mail ou SMS.
- **Abonnement et données** : facture, export complet, suppression du compte.

## Ce qu’on reprend de Growth Gusto

[Growth Gusto](https://growthgusto.fr/) vend une suite proche (59 à 169 € HT/mois, 64 à 182 fonctions selon la formule). On reprend ses bonnes idées, en plus simple et dans un seul prix.

### Deux nouveaux modules

| Module | Ce qu’il fait | Automatique, photo et IA | Réglages |
| --- | --- | --- | --- |
| Hygiène (HACCP) | Relevés de températures, réception des marchandises, étiquettes DLC avec QR code, plan de nettoyage, traçabilité et rappel de lot, non-conformités, registre et plan de maîtrise sanitaire | Photo de l’étiquette produit qui remplit lot et DLC ; tâches du jour poussées sur la tablette ; registre prêt pour un contrôle en un clic ; sondes sans fil en option plus tard | Équipements et seuils de température, tâches et fréquences, responsables, modèles d’étiquettes |
| Réservations | Carnet de réservations, lien de réservation sans commission, plan de salle, garantie contre les absences (empreinte de carte), soirées payées à l’avance | Rappel automatique la veille ; fiche client et allergies transmises à la cuisine ; demande d’avis après le repas | Services et capacités, durée d’une table, règles de garantie, plan de salle |

### Ajouts aux modules existants

- **Schedule** : signature électronique des plannings et documents, mode saisonnier.
- **Stock** : inventaire filmé, l’IA compte les produits à partir d’une vidéo des étagères.
- **Les Fidèles** : cartes cadeaux, abonnements clients.
- **Compta** : trésorerie prévue à 30, 60 et 90 jours, rapprochement bancaire, export vers les logiciels comptables courants.
- **La Carte** : process hygiène par plat, allergies signalées jusqu’au passe.

### Pour toute la suite

- **Mode saisonnier** : abonnement en veille gratuite hors saison, données gardées.
- **Reprise gratuite** des données de l’ancien logiciel (fichiers clients, salariés, fiches techniques).
- **Chaque fonction s’active ou se coupe** dans les réglages, pour une interface aussi simple que le restaurant le veut.
- **Mode hors ligne** sur la tablette, avec envoi dès le retour du réseau.
- **Connecteur IA** : le restaurateur peut interroger ses chiffres depuis Claude ou ChatGPT.
- **Départ simple** : résiliation en un geste, export complet, données gardées 12 mois.

Ce qu’on évite chez eux : beaucoup de fonctions annoncées « bientôt » (caisses Zelty et Lightspeed, banque, SMS) et trois formules à comparer. Ici, on n’affiche que ce qui marche, et tout est inclus.

### Idées reprises pour la caisse

Tickets scellés conformes à la loi anti-fraude (NF525), addition plat par plat, écrans cuisine et bar, prise de commande à table, factures électroniques. Leur caisse est jugée peu fluide : la nôtre devra s’encaisser en trois gestes maximum.

## Caisse

La caisse maison revient dans la suite : Caisse (prise de commande et encaissement sur tablette), Caisse · Gestion (articles, clôtures, rapports) et Écran cuisine. Elle s’appuie sur l’existant : tickets signés, journal, appareils appairés et code par salarié.

**Condition avant toute vente ou usage en service** : depuis le 1er septembre 2026, un logiciel de caisse doit être certifié par un organisme accrédité (AFNOR pour NF525, ou LNE) ; l’attestation de l’éditeur ne suffit plus. Le restaurant qui utilise une caisse non certifiée risque 7 500 € d’amende par logiciel ([Fiducial](https://www.fiducial.fr/Articles-et-dossiers/Suppression-de-l-attestation-de-conformite-des-logiciels-et-systemes-de-caisse)). Tant que la certification n’est pas obtenue, la caisse reste en test et les clients gardent leur caisse actuelle, connectée par Chift.

### Ce que la caisse envoie à chaque module

| Module | Ce que la caisse lui donne | Ce qu’il lui renvoie |
| --- | --- | --- |
| Tableau de bord | CA en direct par service, panier moyen, couverts | — |
| Schedule | CA par heure pour la masse salariale et le planning proposé ; code caisse du salarié relié à sa fiche | Qui est en service, droits par rôle |
| Stock | Chaque plat vendu déstocke ses ingrédients via la fiche technique | Produits en rupture grisés à la caisse |
| Cave | Bouteille ou verre vendu sorti de la cave | Vins disponibles, prix au verre |
| Commandes | Ventes prévues pour calculer les quantités | — |
| La Carte | — | Articles, prix TTC, allergènes, rubriques : la carte publiée met la caisse à jour |
| Hygiène | — | Allergies de la table affichées sur l’écran cuisine |
| Réservations | Table encaissée = table libérée sur le plan de salle | Plan de salle, nom, allergies et acompte de la réservation |
| Les Fidèles | Points crédités à l’encaissement, carte cadeau acceptée en paiement | Client reconnu, récompense à appliquer |
| Avis | Demande d’avis après l’addition aux clients qui l’acceptent | — |
| Devis et événements | Événement encaissé avec l’acompte déduit | Menu du groupe chargé en caisse |
| Compta | Clôture Z, ventilation TVA, moyens de paiement, chaque jour | — |
| Ma Com’ | Plats les plus vendus pour les publications | — |

### Rendre la caisse fluide

Encaisser une table en trois gestes maximum ; addition partagée par plat ou par personne ; mode hors ligne ; écran cuisine qui garde les allergies affichées jusqu’au passe ; tout se règle (rubriques, imprimantes, moyens de paiement, pourboires) dans Réglages.

Sources : [comparatif planning](https://hackceleration.com/fr/labs/meilleur/planning-restaurant), [comparatif stock et fiches techniques](https://hackceleration.com/fr/labs/meilleur/logiciel-gestion-restaurant), [comparatif avis](https://hackceleration.com/fr/labs/meilleur/logiciel-avis-clients-restaurants), [comparatif fidélité](https://hackceleration.com/fr/labs/meilleur/fidelisation-client-restaurants), [Malou](https://www.malou.io/en-us/malou-ai-agent), [Choco](https://choco.com/restaurants), [BinWise](https://home.binwise.com/wine-inventory-software), [Perfect Venue](https://www.perfectvenue.com/industries/fine-dining).

## Base de données commune

Une seule base Supabase (PostgreSQL, région Union européenne). Chaque ligne porte `organisation_id` et `etablissement_id`, et des règles RLS empêchent tout client de voir les données d’un autre.

### Règles de construction

- **Une donnée, un propriétaire** : chaque table appartient à un seul module, qui est le seul à l’écrire. Les autres la lisent ou réagissent à ses événements.
- **Un référentiel partagé** : un fournisseur, un article ou un salarié n’est saisi qu’une fois, dans le socle.
- **Communication par événements** : quand un module fait quelque chose d’utile aux autres (facture validée, réception, devis signé), il écrit une ligne dans la table `evenements`. Les modules abonnés la traitent, même s’ils ne sont pas souscrits plus tard (rien n’est perdu).
- **Rien n’est effacé en silence** : suppressions logiques (`supprime_le`) et journal d’audit sur les données sensibles.
- **Modules activables** : la table `modules_actifs` décide de ce que voit chaque établissement. Un module désactivé garde ses données.

### Socle (partagé par tous)

| Table | Contenu | Utilisée par |
| --- | --- | --- |
| organisations | Société cliente : raison sociale, SIREN, TVA intracom, adresse | Tous, Compta, Devis |
| etablissements | Nom, adresse, horaires, convention collective (HCR), fuseau | Tous |
| utilisateurs | Compte de connexion (Supabase Auth) | Tous |
| membres | Lien utilisateur ↔ établissement + rôle (gérant, directeur, manager, salarié) | Tous |
| permissions | Droits par rôle et par module (lire, modifier, valider) | Tous |
| modules\_actifs | Modules souscrits, dates d’essai et d’activation | Tableau de bord |
| abonnements | Client Stripe, offre, statut, prochaine échéance | Tableau de bord, Compta |
| salaries | Fiche salarié : identité, contrat, poste, taux horaire, date d’entrée | Schedule, Compta, Devis |
| fournisseurs | Nom, SIRET, contacts, e-mail de commande, délais, jours de livraison | Brigade, Stock, Cave, Commandes, Compta |
| articles | Catalogue unique : produits achetés, vins, boissons, plats ; catégorie, unité, TVA | Stock, Cave, Brigade, Commandes, La Carte |
| unites | Unités et conversions (bouteille = 75 cl = 6 verres) | Stock, Cave, Brigade |
| clients | Clients finaux : coordonnées, consentements, origine | Les Fidèles, Devis, Avis |
| ventes\_importees | Ventes du soir importées de la caisse : article, quantité, montant HT/TTC, TVA, service | Brigade, Stock, La Carte, Compta, Tableau de bord |
| documents | Fichiers (factures, justificatifs, devis signés) dans le stockage Supabase, avec durée de conservation | Tous |
| evenements | File des événements entre modules | Tous |
| journal\_audit | Qui a fait quoi, quand | Tous |
| notifications | Alertes et messages dans l’appli | Tous |
| indicateurs | Chiffres choisis pour le tableau de bord, par utilisateur | Tableau de bord |

### Tables propres à chaque module

| Module | Tables principales |
| --- | --- |
| Schedule | plannings, creneaux, pointages, absences, justificatifs, demandes (congés, jour off), compteurs, variables\_paie, tablettes\_pointage |
| Brigade | factures\_achat, lignes\_facture, historique\_prix, fiches\_techniques, ingredients\_fiche |
| Stock | emplacements\_stock, mouvements\_stock, inventaires, lignes\_inventaire, seuils |
| Cave | vins (détail des articles de type vin : domaine, appellation, millésime, couleur), emplacements\_cave, allocations, mouvements\_cave |
| Commandes | commandes\_fournisseur, lignes\_commande, receptions, ecarts\_reception |
| La Carte | cartes, rubriques, elements\_carte (article + prix de vente + allergènes + origine), menus, qr\_codes |
| Ma Com’ | comptes\_reseaux, publications, calendrier\_editorial, medias |
| Avis | sources\_avis, avis, reponses, demandes\_avis |
| Les Fidèles | programmes, cartes\_fidelite, points, recompenses, abonnements\_clients, campagnes |
| Compta | exports\_compta, lots\_envoi, factures\_electroniques\_recues, parametres\_cabinet |
| Devis & Événements | devis, lignes\_devis, acomptes, factures\_vente, evenements\_clients, besoins\_evenement |

**Cave et Stock** partagent la table `articles` : un vin est un article de type « vin », détaillé dans `vins`. La Cave gère ses propres mouvements et les transmet au Stock, ce qui permet de vendre la Cave seule.

## Liens entre applis

Chaque module lit et écrit dans le socle commun ; seules les ventes de la caisse entrent de l’extérieur, chaque soir.

*Diagram: Tout passe par le socle commun : saisi une fois, utilisé partout (architecture de la suite · socle commun, 12 modules, 1 source externe)*

Les 12 flux principaux, déclenchés par des événements dans la table `evenements` :

| Flux | De → vers | Quand | Ce qui passe |
| --- | --- | --- | --- |
| Ventes du soir | Caisse du marché → Brigade, Stock, La Carte, Compta, Tableau de bord | Chaque nuit | Articles vendus, quantités, CA HT et TTC par taux de TVA |
| Déstockage | Brigade → Stock | Après l’import des ventes | Ingrédients consommés selon les fiches techniques |
| Food cost | Brigade → La Carte, Tableau de bord | Facture validée ou fiche modifiée | Coût de revient par plat, alerte de marge |
| Suggestion de commande | Stock → Commandes | Seuil d’alerte atteint | Articles et quantités proposés |
| Commande | Commandes → fournisseur | Commande validée par une personne habilitée | Bon de commande par e-mail |
| Réception | Commandes → Stock, Brigade | Livraison pointée | Quantités reçues, écarts avec la commande |
| Facture fournisseur | Plateforme agréée → Brigade → Compta | Facture reçue, puis validée | Prix contrôlés face à la commande, pièce archivée |
| Vins | Cave → Stock, La Carte | Entrée, sortie, nouveau millésime | Mouvements, prix d’achat, prix de vente conseillé |
| Personnel | Schedule → Compta, Tableau de bord | Chaque jour et en fin de mois | Coût du personnel face au CA, variables de paie |
| Événement | Devis → Schedule, Commandes, Compta, Les Fidèles | Devis signé | Besoins en personnel et en produits, acompte, facture, fiche client |
| Nouvelle carte | La Carte → Ma Com’ | Carte publiée | Textes et visuels à publier |
| Avis | Les Fidèles → Avis → Ma Com’ | Après une visite, puis avis choisi | Demande d’avis aux clients consentants, avis republié nom masqué |

## Automatisation

Chaque tâche répétitive se fait seule ; le restaurateur ne fait que valider d’un geste ce qui engage son argent ou son image. Quand l’automatique échoue, une solution de secours prend moins d’une minute.

| Tâche | Ce qui se fait seul | Secours | Geste du restaurateur |
| --- | --- | --- | --- |
| Ventes du soir | Connexion à la caisse, lecture de la clôture chaque nuit | Photo du ticket Z lue par l’IA, ou fichier exporté de la caisse | Aucun ; rappel à 10 h si rien n’est arrivé |
| Factures fournisseurs | Facture transférée à une adresse e-mail dédiée, lue par l’IA, prix comparés à la commande | Photo de la facture papier | Valider les écarts signalés |
| Commandes | Bon préparé selon le stock, les ventes et les jours de livraison | Modifier les quantités | Valider l’envoi |
| Stock | Décompté depuis les ventes et les fiches techniques | Inventaire au téléphone, rayon par rayon | Inventaire mensuel |
| Avis | Agent IA qui lit chaque nouvel avis et rédige une réponse dans le ton du restaurant | Réponse à copier quand le site n’a pas d’API | Valider ou corriger, puis publier |
| Ma Com’ | Publications proposées depuis la carte, les événements et les avis | — | Valider |
| Compta | Envoi mensuel au cabinet : ventes, factures, variables de paie | Export à la demande | Aucun |
| Planning | Planning de la semaine proposé à partir de la semaine type et des congés | — | Ajuster, puis envoyer |

### Connexion aux caisses

Un connecteur unique couvre la plupart des caisses françaises au lieu d’une intégration par marque. [Chift](https://www.chift.eu/blog/top-9-pos-apis-to-integrate-with-in-france-in-2026) propose une API unifiée qui lit ventes, commandes et clôtures de 28 caisses, dont Zelty, L’Addition, Lightspeed, SumUp (Tiller), Popina, Innovorder, Cashpad, Square et Zettle ([liste des caisses](https://docs.chift.eu/unified-apis/pos/coverage)). Son prix n’est pas public : un devis est à demander. Sans connecteur, l’accès se négocie caisse par caisse via leurs programmes partenaires, et la plupart ne donnent leurs clés qu’aux partenaires.

### Agent IA des avis

Les avis Google arrivent par l’[API Business Profile](https://developers.google.com/my-business/content/reviews-api), qui permet aussi de publier la réponse ; l’accès doit être demandé à Google. L’agent ne publie jamais sans validation, ne promet aucun geste commercial et signale les avis à risque (hygiène, accident, menace) sans y répondre. Pour TripAdvisor, l’existence d’une API de réponse reste à vérifier ; à défaut, la réponse est copiée en un clic.

Le fournisseur d’IA devient un sous-traitant RGPD de plus, à ajouter à la liste et au contrat de sous-traitance.

## Conformité légale

Chaque règle ci-dessous devient une fonction ou un garde-fou dans l’appli. Les textes juridiques (CGV, contrats, politiques) doivent être relus par un avocat avant la première vente.

### Pour toute la suite

- **Éditeur** : mentions légales complètes, CGV/CGU professionnelles (prix, durée, résiliation, limitation de responsabilité, disponibilité du service), factures d’abonnement conformes.
- **RGPD, double rôle** : responsable de traitement pour les données des restaurateurs clients ; sous-traitant (article 28) pour les données de leurs salariés et de leurs clients. Contrat de sous-traitance accepté à l’inscription, liste des sous-traitants (Supabase, Cloudflare, Stripe, envoi d’e-mails), registre des traitements.
- **Sécurité** : hébergement dans l’Union européenne, chiffrement, double authentification pour les gérants, sauvegardes, journal d’audit. Procédure en cas de fuite : notification à la CNIL sous 72 heures.
- **Droits des personnes** : export complet des données et suppression du compte depuis l’appli, durées de conservation réglées table par table.
- **Facturation électronique** : depuis le 1er septembre 2026, toutes les entreprises doivent pouvoir recevoir leurs factures électroniques via une plateforme agréée ; les PME et TPE devront les émettre à partir du 1er septembre 2027 ([economie.gouv.fr](https://www.economie.gouv.fr/node/3241932)). La suite ne devient pas plateforme agréée : elle se connecte à celle du client pour recevoir (Brigade, Compta) et, à partir de 2027, émettre (Devis).

### Par module

| Module | Règles principales | Ce que l’appli fait |
| --- | --- | --- |
| Schedule | Code du travail (décompte du temps de travail, repos, durées maximales), convention HCR, recommandations CNIL sur le pointage | Pointage sur tablette, sans biométrie ni géolocalisation ; alertes repos et durées ; décomptes conservés et exportables pour l’inspection ; salariés informés du traitement |
| Schedule (absences) | Données de santé interdites sauf nécessité | Justificatif d’arrêt sans diagnostic, accès gérant seul, suppression automatique après un délai réglable |
| Schedule (paie) | La paie engage la responsabilité de qui la produit | Variables de paie seulement (heures, absences, primes), pas de bulletin ; masse salariale affichée comme estimation |
| Brigade, Compta | Conservation des pièces : 6 ans (fiscal) et 10 ans (comptable) ; facture électronique gardée dans son format d’origine | Archivage sans modification possible, horodaté, durée de conservation bloquée |
| La Carte | Information sur les 14 allergènes, prix TTC service compris, origine des viandes, mention « fait maison » encadrée | Champs allergènes et origine obligatoires par plat, carte bloquée tant qu’ils manquent, prix affichés TTC |
| La Carte, Ma Com’ (alcool) | Loi Évin : publicité limitée à une information objective, message sanitaire, pas d’incitation | Modèles de textes conformes, message sanitaire ajouté automatiquement, alerte sur les mots incitatifs |
| Ma Com’ | Droit à l’image, musique protégée, règles sur l’influence commerciale | Consentement écrit avant de publier une photo de salarié ou de client, bibliothèque de musiques libres de droits |
| Avis | Faux avis interdits (pratique commerciale trompeuse), information sur le contrôle des avis | Aucune création ni achat d’avis ; demandes envoyées à tous les clients, pas seulement aux satisfaits ; aucune récompense contre un avis ; nom du client masqué quand un avis est republié |
| Les Fidèles | Droit de la consommation (information avant contrat, rétractation, résiliation en ligne simple, médiateur), prospection par e-mail ou SMS avec accord préalable, loi Évin | Parcours d’abonnement conforme, bouton de résiliation, cases de consentement non précochées, lien de désinscription ; récompenses sans alcool par défaut |
| Devis & Événements | Mentions obligatoires du devis et de la facture, TVA à 10 % (food) et 20 % (alcool), acompte ou arrhes à préciser (sans précision, ce sont des arrhes) | Choix acompte ou arrhes sur chaque devis, TVA ventilée automatiquement, conditions d’annulation imprimées |
| Commandes, Stock, Cave | Pas de règle propre ; le bon de commande engage le client | Validation par une personne habilitée avant envoi au fournisseur |

**Hygiène** : le règlement (CE) n° 852/2004 impose un plan de maîtrise sanitaire (températures, nettoyage, traçabilité, formation). L’appli tient le registre horodaté, impossible à modifier après coup, et le présente en un clic lors d’un contrôle. **Réservations** : l’empreinte de carte et les frais d’absence doivent être annoncés avant la réservation, avec des conditions d’annulation claires.

## Ordre de construction

On construit le socle et Schedule, on vend, puis on ajoute les modules par familles qui partagent les mêmes données. Chaque module n’entre dans le pack qu’après une bêta gratuite chez 2 ou 3 restaurateurs.

1. **Phase 1 — Socle + Schedule** : cloisonnement des établissements et tests, tableau de bord, droits, CA saisi à la main ou par photo du ticket Z, inscription avec essai gratuit, Stripe (mode test puis réel), pages légales. Condition de vente : textes relus par un avocat, cloisonnement prouvé avec de faux clients.
2. **Phase 2 — Achats** et connexion aux caisses : Brigade (factures, réception des factures électroniques), Stock, Commandes et Compta. Ils partagent fournisseurs et articles, et Compta reçoit déjà les factures validées.
3. **Phase 3 — Carte et Cave** : La Carte s’appuie sur les fiches techniques et les prix d’achat ; la Cave reste vendable seule.
4. **Phase 4 — Visibilité et clients** : Ma Com’, Avis, Les Fidèles. C’est la phase la plus exposée au droit de la consommation et à la loi Évin.
5. **Phase 5 — Devis & Événements** : à livrer avant l’été 2027, pour émettre les factures électroniques des clients professionnels dès le 1er septembre 2027.

La caisse maison revient comme module (voir Caisse). Elle écrit directement dans `ventes_importees`, sans rien changer aux autres.

## Décisions à prendre

- [ ] **Nom commercial** de la suite, de l’adresse web et des modules (« Les Fidèles du Bistrot » devient un nom générique).
- [ ] **Société éditrice** : vendre via SLJ HOLDING ou créer une société dédiée, pour séparer les risques ; assurance responsabilité civile professionnelle d’éditeur de logiciel.
- [ ] **Prix** unique de 39 € HT/mois par établissement, tout compris : vérifier la marge une fois les coûts connus (connecteur caisse, IA, Supabase payant), et décider si ce prix reste garanti aux premiers clients quand de nouveaux modules arrivent.
- [ ] **Plateforme agréée** à connecter pour les factures électroniques.
- [ ] **C**onnecteur caisse : demander un devis à Chift, ou négocier l’accès caisse par caisse.
- [ ] **Hébergement payant** : le plan gratuit de Supabase met les projets en pause et limite les sauvegardes, ce qui ne convient pas à des clients qui paient. Cloudflare Pages peut rester gratuit.
- [ ] **Données actuelles du Bistrot** : les reprendre comme premier client, ou repartir d’une base neuve.

* [ ] **Certification de la caisse** : demander un devis à l’AFNOR (NF525) ou au LNE, et décider si la caisse est vendue dès le lancement ou ajoutée une fois certifiée.
