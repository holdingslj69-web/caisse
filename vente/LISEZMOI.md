# Suite vendue : mise en ligne
Tout est séparé du Bistrot : autre projet Supabase, autre site Cloudflare, autre Worker d'IA. Ne jamais mettre les clients dans la base du Bistrot.
1. **Yannis** : nom de la suite, société, avocat (`schedule/legal.html`), assurance, prix de chaque module, comptes Supabase (offre payante, Paris), Cloudflare (Workers payant), Stripe, e-mail d'envoi (SMTP).
2. Remplir `vente/config.json` (aucun secret), puis `python3 vente/construire.py` → `dist-vente/`. Essai : `--essai`.
3. Base : `schema.sql`, `v2` à `v30` (dépôt schedule), puis `vente/ordre-sql.txt` dans l'ordre, puis `suite_v1.sql`, puis `suite_effacement_v1.sql` (cette dernière refuse de s'installer dans la base du Bistrot).
4. Fonctions : `compte-salarie`, `notifier`, `abonnement-stripe`. Worker `worker/brigade-ia.js` avec `SUPABASE_URL`, `SITES`, `SUITE=1` et la liaison `AI`.
5. Ouvrir un module à la vente : `update suite_modules set prix_ht = 19, en_vente = true where code = 'hygiene';`, le même prix dans `config.json` et le prix Stripe dans `STRIPE_PRIX`.
Tests : `bash tests/suite/lancer.sh`, `python3 vente/construire.py --essai && node tests/suite/aide.mjs`.
