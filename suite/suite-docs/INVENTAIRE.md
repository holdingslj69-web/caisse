# Inventaire de l'existant (17 décembre 2026)

Recherche faite sous `/Users/utente/Desktop` (tous sous-dossiers) et dans les artefacts claude.ai de yannis. **Rien n'a été déplacé, modifié ni supprimé.**

## Trouvé

| Appli | Où | Technique | Données | Ce qu'on reprend |
| --- | --- | --- | --- | --- |
| **Schedule** | artefact claude.ai « Schedule » (1 180 lignes, un seul `index.html`) | HTML + JS sans framework ; base de l'artefact (`staff/*`, `semaines/*`, `config/main`, espaces salariés) | 6 salariés d'exemple (Karim B., Léa M., Tom R., Inès D., Hugo P., Sarah K.), 2 semaines (23/11 et 30/11/2026), charges ×1,4 | **La charte CSS complète** (reprise à l'identique), les règles HCR (pauses, repos 11 h, 48 h, mineurs, délai de prévenance 8 j), presets de services, badgeuse à code, couleurs salariés |
| **Les Fidèles du Bistrot** | `Desktop/fideles-du-bistrot-site/` (+ `.zip`, + copie `Les Fidèles du Bistrot.html`) ; artefact « Les Fidèles du Sèze » | HTML + supabase-js ; projet Supabase **de production** `aypsqrhjmobxduqogqvh` ; fonctions `comptoir`, `google-wallet`, `notifier`, `paiement` | tables `clients`, `mouvements_points`, `soldes_points`, `cadeaux`, `statuts`, `abonnements`, `annonces`, `reglages`, `reglages_prives`, `changements_statut` ; ~30 fonctions RPC (`crediter_achat`, `valider_cafe`, `utiliser_cadeau`, `supprimer_mon_compte`…) | modèle points / cadeaux / statuts / abonnement café, carte Google Wallet, suppression de compte par le client. Charte propre (vert / crème / or) : **non reprise**, la suite suit Schedule |
| **Caisse du Bistrot** (données) | `Desktop/controle-fiscal-caisse-2026-12-06-au-2026-12-15/` (export fiscal du 15/12/2026, version 15) | Supabase (même projet) ; tickets chaînés SHA-256 + signature, JET, clôtures J/M/A, ouvertures/fermetures de tiroir, appareils autorisés, code salarié, `heure_bascule` 5 h | 62 articles (catalogue), 11 tickets, 4 clôtures, 91 événements du journal, attestation éditeur (SLJ editing) | **modèle de données de la caisse** (repris dans `caisse_*`), catalogue et tickets (copiés comme données de test du 1er établissement) |
| **Brigade, atelier du chef** | artefact claude.ai | page web | — | idées Factures / fiches techniques |
| **Ma Com'** | artefact claude.ai | page web | — | idées publications |
| **Inventaire mensuel** | artefact claude.ai | page web | — | inventaire par zone |
| **Carte QR code – maquette** | artefact claude.ai (Design) | maquette | — | idées La Carte |
| **Maquette de la suite** / **Plan de la suite** | artefacts + `Desktop/suite-claude-code.zip` | maquette + cahier des charges | — | copiés dans `suite-docs/` (`maquette-reference.html`, `PLAN-PRODUIT.md`) |

## Pas trouvé (à me fournir si on veut réutiliser leur code)

- **Code source de la Caisse, Caisse · Gestion et Écran cuisine** : le dossier `Desktop/logiciel de caisse/` est vide et aucun artefact ne porte ces noms. Seul l'export fiscal est sur le poste. ⇒ La caisse de la suite est **reconstruite à partir du modèle de l'export** (mêmes champs : numéro continu, chaînage, signature, JET, clôtures), en mode « En test ».
- **Tableau de bord** et **La Carte** (appli) : pas de code trouvé (seulement la maquette QR).
- **Projet Cloudflare Pages `le-bistrot.pages.dev`** : aucun `wrangler.toml` ni dépôt git local.
- **Schéma SQL / migrations Supabase** de production : absents du poste. La clé `anon` (publique) du projet de production figure dans `index.html` des Fidèles ; **aucune clé secrète trouvée** (ni service_role, ni Stripe secrète, ni Anthropic).

## Fichiers sensibles repérés (non lus, non copiés)

- `Desktop/stripe_backup_code.txt` : **non ouvert**. À ranger dans un gestionnaire de mots de passe plutôt que sur le bureau.

## Outils du poste

Pas de Node, Docker, Supabase CLI ni Postgres installés ; Python 3.9 et git présents. ⇒ appli sans étape de compilation (HTML/CSS/JS), serveur local Python, tests RLS sur un Postgres embarqué (`pgserver`, installé dans un venv temporaire, hors projet).
