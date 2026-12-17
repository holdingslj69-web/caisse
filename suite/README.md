# Suite pour restaurateurs (version 1, branche `suite/v1`)

Une seule appli web installable (PWA), aux couleurs de Schedule / Le Bistrot, avec 16 onglets :
Accueil · Caisse · Planning · Factures · Stock · Commandes · Cave · Hygiène · Réservations · La Carte · Devis · Les Fidèles · Ma Com' · Avis · Compta · Réglages.

Documentation : `suite-docs/` (BRIEF, DESIGN, INVENTAIRE, PLAN-TECHNIQUE, PLAN-PRODUIT).

## Lancer l'appli sur cet ordinateur

```bash
cd ~/Desktop/suite-restaurateurs/app && python3 -m http.server 8765 --bind 127.0.0.1
```

Puis ouvrir http://127.0.0.1:8765/. Sans `config.js` rempli, l'appli tourne en **mode local** : les données
(copie du Bistrot + exemples marqués « exemple ») sont enregistrées dans le navigateur. Réglages → Abonnement et
données → « Réinitialiser » repart de la copie.

## Tests d'isolation (RLS)

```bash
cd ~/Desktop/suite-restaurateurs && .venv/bin/python tests/test_rls.py
```

`.venv` pointe vers un environnement Python temporaire (pgserver + psycopg2). S'il a disparu :
`python3 -m venv .venv && .venv/bin/pip install pgserver psycopg2-binary`.

## Brancher un projet Supabase DE TEST (jamais la production)

1. Créer un projet Supabase **de test** en région UE (le projet de production `aypsqrhjmobxduqogqvh` n'est pas touché).
2. Appliquer dans l'ordre `supabase/migrations/0001_socle.sql`, `0002_modules.sql`, `0003_caisse.sql`, puis `supabase/seed/bistrot.sql`.
3. Déployer la fonction `supabase/functions/ia-photo` et poser la clé Claude **comme secret serveur** :
   `supabase secrets set ANTHROPIC_API_KEY=...` (jamais dans le navigateur ni dans git).
4. Renseigner `app/config.js` avec l'URL du projet et la clé **anon** (publique). Rien d'autre.

## Ce qui reste à faire hors code

Clé API Claude (serveur), Stripe en mode test, contrat Chift, certification NF525/LNE de la caisse,
relecture juridique des pages `app/legal/` (marquées « À FAIRE VALIDER »), déploiement Cloudflare Pages.
