# Suite vendue : mise en ligne
Tout est séparé du Bistrot : autre projet Supabase, autre site Cloudflare, autre Worker d'IA. Ne jamais mettre les clients dans la base du Bistrot.
1. **Yannis** : nom de la suite, société, avocat (`schedule/legal.html`), assurance, prix de chaque module, comptes Supabase (offre payante, Paris), Cloudflare (Workers payant), Stripe, e-mail d'envoi (SMTP).
2. Remplir `vente/config.json` (aucun secret), puis `python3 vente/construire.py` → `dist-vente/`. Essai : `--essai`.
3. Base : `schema.sql`, `v2` à `v30` (dépôt schedule), puis `vente/ordre-sql.txt` dans l'ordre, puis `suite_v1.sql`, `suite_v2.sql` (formulaire de départ, mini-tutos), puis `suite_effacement_v1.sql` (cette dernière refuse de s'installer dans la base du Bistrot).
4. Fonctions : `compte-salarie`, `notifier`, `abonnement-stripe`. Worker `worker/brigade-ia.js` avec `SUPABASE_URL`, `SITES`, `SUITE=1` et la liaison `AI`.
5. Ouvrir un module à la vente : `update suite_modules set en_vente = true where code = 'hygiene';` (prix déjà posés : Schedule 24,99 €, modules 15 €, `iaplus` 9,99 €), le même prix dans `config.json` et le prix Stripe dans `STRIPE_PRIX`.
6. Météo (Copilote) : dans la fonction de `v27.sql`, remplacer l'adresse du Bistrot (`User-Agent`) par celle du site vendu, MET Norway l'exige.
7. **Nom** : « Le Commis » est pris (lecommis.fr, logiciel pour restaurants). Vérifier INPI (classes 9, 35, 42) et nom de domaine avant de choisir.
8. **Caisse** : hors catalogue tant que la société d'édition n'existe pas et que l'attestation (modèle BOI-LETTRE-000242, nominative) n'est pas validée par un fiscaliste ; forfait à 99 € prévu à ce moment-là.
Tests : `bash tests/suite/lancer.sh`, `python3 vente/construire.py --essai && node tests/suite/aide.mjs && node tests/suite/tutos.mjs`.
