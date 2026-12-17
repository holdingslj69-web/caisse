# Plan technique

## Arborescence

```
suite-restaurateurs/
  app/                  PWA servie telle quelle par Cloudflare Pages (aucune compilation)
    index.html          coquille : bandeau, onglets, panneau, toast
    css/suite.css       charte Schedule à l'identique + composants de la suite
    js/core.js          utilitaires, icônes SVG, panneau, toast, routeur d'onglets
    js/store.js         accès aux données : pilote « local » (copie du Bistrot) ou pilote Supabase
    js/ia.js            « Ajouter par photo » + propositions ; appelle la fonction serveur ia-photo
    js/m-*.js           un fichier par module (accueil, caisse, planning, achats, cave-carte, hygiene-resa, clients, devis, compta, reglages)
    data/bistrot-copie.json   copie des données du Bistrot (salariés, semaines, catalogue et tickets de caisse)
    manifest.webmanifest, sw.js, icones, legal/*.html (« À FAIRE VALIDER »)
    config.js           URL + clé anon d'un projet Supabase DE TEST (vide = pilote local)
  supabase/
    migrations/0001_socle.sql     socle + RLS + audit + événements
    migrations/0002_modules.sql   tables des modules + RLS générique
    migrations/0003_caisse.sql    caisse (tickets chaînés, JET, clôtures) en mode test
    functions/ia-photo/index.ts   seul endroit où l'API Claude est appelée (clé en secret serveur)
    seed/bistrot.sql              premier établissement (généré depuis la copie)
  tests/test_rls.py     Postgres embarqué : applique les migrations, crée 2 établissements, prouve l'étanchéité
  tools/                générateur du seed, serveur local
```

## Données

- Chaque table métier porte `organisation_id`, `etablissement_id`, `cree_le`, `modifie_le`, `supprime_le`.
- **RLS partout** : une fonction `app.peut(etab, module, action)` lit `membres` + `permissions` ; les politiques de toutes les tables de module sont générées par une seule procédure (`app.proteger(table, module)`) pour qu'aucune table n'y échappe. Le test vérifie qu'**aucune** table du schéma `public` n'est sans RLS.
- Rôles : `gerant` > `directeur` > `manager` > `salarie`. Permissions par rôle et par module : `lire`, `modifier`, `valider`. Justificatifs d'absence : lisibles par le gérant seul.
- `evenements` : file entre modules (`type`, `source`, `charge` JSON, `traite_par` tableau). Ex. `vente.ticket` (caisse) → stock, fidèles, avis, compta ; `carte.publiee` → caisse, ma com'.
- `modules_actifs` : une ligne par (établissement, module) ; un module coupé disparaît des onglets mais garde ses données.
- Suppression logique (`supprime_le`) ; les vues filtrent ; `journal_audit` alimenté par trigger sur les tables sensibles (salariés, permissions, membres, caisse, factures).
- Caisse : tables **en insertion seule** (triggers qui refusent UPDATE/DELETE), numérotation continue et chaînage SHA-256 calculés en base, comme la caisse actuelle. Colonne `mode` = `test` tant que `etablissements.caisse_certifiee` est faux.

## IA

- Navigateur → `POST /functions/v1/ia-photo` (jeton de l'utilisateur) → la fonction vérifie le membre, appelle l'API Claude avec `ANTHROPIC_API_KEY` (secret Supabase), renvoie des champs JSON. **Aucune clé dans le navigateur ni dans git.**
- Sans projet configuré (mode local), `ia.js` renvoie une lecture **d'exemple** marquée comme telle, pour tester les parcours.
- Tout champ rempli par l'IA porte `data-ia` (bordure bleue) jusqu'à validation ; les propositions vont dans `a_valider`. Réglages > Assistant IA : liste de ce qu'il peut faire seul (par défaut : rien d'engageant).

## Front

- Une seule page, onglets dans le bandeau (ordre imposé), contenu en `<section>` par module, panneau par le bas, toast — même markup et mêmes classes que Schedule.
- `store.js` : API `list/get/insert/update/remove(table…)` identique pour les deux pilotes ; le pilote local garde les données dans `localStorage` (clé par établissement) et part de `data/bistrot-copie.json`.
- PWA : manifest + service worker (cache de la coquille, réseau d'abord pour les données).

## Tests et vérifications

1. `tests/test_rls.py` : migrations sur Postgres 16 embarqué ; 2 organisations / 2 établissements / 4 utilisateurs ; pour **chaque** table : un membre ne lit ni n'écrit les lignes de l'autre établissement ; un salarié ne lit pas les justificatifs ; la caisse refuse UPDATE/DELETE ; chaînage continu.
2. Vérification visuelle dans le navigateur à 375 px, 768 px et 1280 px, clair et sombre.

## Ce qui ne se fait pas ici (sans yannis)

Créer le projet Supabase de test (région UE, `eu-west-3` Paris), y appliquer les migrations ; clé API Claude (secret serveur) ; Stripe mode test (clé publiable + webhook) ; contrat Chift ; certification NF525/LNE ; relecture juridique ; mise en production Cloudflare Pages.
