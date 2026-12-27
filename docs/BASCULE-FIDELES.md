# Les Fidèles : passage sur la base commune

Avant : projet Supabase « fideles-du-seze » + site fideles-du-seze.pages.dev (copie exacte du 27/12/2026 dans `docs/ancien-fideles/`, fonctions dans `supabase/fideles/`).
Après : tables `fid_*` du projet « schedule », appli dans `fideles/` (adresse `/caisse/fideles/`, autre restaurant : `?r=<code>`).

**État au 27/12/2026 : étapes 1 à 7 faites avec l'accord de Yannis (1 client repris, 15 fiches d'essai laissées). Restent : envoi des e-mails aux clients (SMTP à régler dans Authentication › Emails, sinon Supabase n'écrit qu'aux membres du projet), clé Stripe dans « schedule » (étape 8), tablette (9), redirection de l'ancien site (10).** L'ancien projet reste intact jusqu'à la fin : retour arrière possible.

1. Vérifier : région du projet « schedule » (Paris, vérifié le 27/12/2026), envoi des e-mails (modèle, limite d'envoi), adresse `…/caisse/fideles/**` dans Authentication › URL Configuration. Ne PAS rouvrir les inscriptions libres.
2. Projet « schedule » › SQL Editor : `supabase/fideles_v1.sql`, puis `supabase/fideles_import.sql`.
3. Déployer, sans « Verify JWT » : `supabase/fonctions/fideles-compte`, `fideles-comptoir`, `fideles-notifier`, `fideles-paiement`.
4. Reprise : `supabase/fideles/export.sql` dans l'ancien projet, puis `select fid.importer(<gérant>, 'bistrot', '…'::jsonb);` (refuse au moindre écart ; laisse de côté les clients @example.com).
5. Caisse : `update caisse_fidelite set locale = true where owner_id = <gérant>;` (retour arrière : `false`, l'ancienne liaison est gardée).
6. Fusionner cette branche ; même `js/applis.js` dans le dépôt schedule.
7. Notifications automatiques : `select cron.schedule('fid-notifs', '7 * * * *', …)` vers `fideles-notifier` avec `{"mode":"auto"}` ; arrêter `fds-notifs-auto` dans l'ancien projet.
8. Abonnement café : `insert into fid_stripe (owner_id, actif) values (<gérant>, true)`, clé `STRIPE_SECRET_KEY` saisie par Yannis si elle manque, puis Réglages › « Relier Stripe à l'appli ».
9. Yannis : redéfinir la tablette du comptoir (Réglages). Clients : rouvrir leur carte avec le lien reçu par e-mail, réactiver les notifications.
10. Ancien site : le remplacer par une redirection vers la nouvelle adresse (garder `?inscription=`).

Avant de vendre Les Fidèles à d'autres : Stripe Connect (un compte par restaurant), textes légaux propres à chaque restaurant, `module_ok('fideles')` dans `fid_is_staff`, tables `fid_*` dans l'export et l'effacement de la suite.
