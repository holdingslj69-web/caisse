-- =====================================================================
-- Tests automatisés : impossibilité de modifier rétroactivement les opérations validées
-- (article 286-I-3° bis du CGI). Chaque test qui échoue arrête tout avec « ÉCHEC ».
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;

-- Garde-fou : jamais en production
do $$ begin
  if coalesce((select nom from caisse_environnement), 'production') <> 'test' then
    raise exception 'ÉCHEC : ces tests ne tournent que dans une base de TEST (caisse_environnement = test).';
  end if;
end $$;

create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'OK  % — refusé : %', p_motif, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : % — l''opération a été acceptée : %', p_motif, p_sql;
end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if;
  raise notice 'OK  %', p_motif;
end $$;

-- ------------------------------------------------------------------ Données : un établissement, deux ventes, un avoir
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111') on conflict do nothing;
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'Léa', 'Martin', 'manager') on conflict do nothing;
insert into caisse_parametres (owner_id, enseigne) values ('11111111-1111-1111-1111-111111111111', 'Bistrot de test') on conflict do nothing;
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);

create temp table t_ids (nom text primary key, id uuid);
insert into t_ids select 'v1', (caisse_creer_ticket('11111111-1111-1111-1111-111111111111', 'vente',
  '[{"libelle":"Café","prix":2,"tva":10,"quantite":2,"montant":4},{"libelle":"Verre de vin","prix":6,"tva":20,"quantite":1,"montant":6}]',
  '[{"mode":"cb","montant":10}]', 0, '22222222-2222-2222-2222-222222222222', 'Léa M', 'iPad test', null, '5', 2)).id;
insert into t_ids select 'v2', (caisse_creer_ticket('11111111-1111-1111-1111-111111111111', 'vente',
  '[{"libelle":"Plat du jour","prix":15,"tva":10,"quantite":1,"montant":15}]',
  '[{"mode":"especes","montant":20}]', 5, '22222222-2222-2222-2222-222222222222', 'Léa M', 'iPad test', null, '3', 1)).id;

select pg_temp.verifier((select count(*) from caisse_tickets) = 2, 'deux ventes enregistrées');
select pg_temp.verifier((select array_agg(numero order by numero) from caisse_tickets) = array[1,2]::bigint[], 'numérotation continue 1, 2');
select pg_temp.verifier((select hash_precedent from caisse_tickets where numero = 2) = (select hash from caisse_tickets where numero = 1), 'ticket 2 chaîné au ticket 1');

select pg_temp.verifier((select bool_and(l ? 'montant_ht' and l ? 'taux_tva' and l ? 'prix_unitaire_ttc') from caisse_tickets t, jsonb_array_elements(t.lignes) l where numero = 1)
  and (select (lignes->1->>'montant_ht')::numeric = 5 from caisse_tickets where numero = 1), 'BOFiP §50 : chaque ligne a prix unitaire, total HT (6 € TTC à 20 % → 5 € HT) et taux de TVA');
select pg_temp.verifier((select appareil_nom = 'iPad test' and cree_le is not null from caisse_tickets where numero = 1), 'BOFiP §50 : identifiant de caisse et horodatage enregistrés');

-- ------------------------------------------------------------------ 1. Une vente validée ne peut être ni modifiée ni supprimée
select pg_temp.doit_echouer($$update caisse_tickets set total_ttc = 1 where numero = 1$$, 'modifier le montant d''un ticket');
select pg_temp.doit_echouer($$update caisse_tickets set reglements = '[{"mode":"especes","montant":10}]' where numero = 1$$, 'changer le moyen de paiement');
select pg_temp.doit_echouer($$update caisse_tickets set cree_le = cree_le - interval '1 day' where numero = 2$$, 'antidater un ticket');
select pg_temp.doit_echouer($$delete from caisse_tickets where numero = 2$$, 'supprimer un ticket');
select pg_temp.doit_echouer($$truncate caisse_tickets cascade$$, 'vider la table des tickets');

-- ------------------------------------------------------------------ 2 et 3. Annulation = opération inverse traçable (motif, auteur, horodatage)
select pg_temp.doit_echouer($$select caisse_avoir_interne('11111111-1111-1111-1111-111111111111', (select id from t_ids where nom = 'v1'), '', 'cb', null, 'Léa M', 'iPad test')$$, 'avoir sans motif');
insert into t_ids select 'a1', (caisse_avoir_interne('11111111-1111-1111-1111-111111111111', (select id from t_ids where nom = 'v1'),
  'Erreur de table', 'cb', '22222222-2222-2222-2222-222222222222', 'Léa M', 'iPad test')).id;
select pg_temp.verifier((select type = 'avoir' and total_ttc = -10 and motif = 'Erreur de table' and employe_nom = 'Léa M' and cree_le is not null
  and ticket_origine = (select id from t_ids where nom = 'v1') and numero = 3 from caisse_tickets where id = (select id from t_ids where nom = 'a1')),
  'avoir n°3 : montant inverse, motif, auteur, horodatage, lien vers la vente');
select pg_temp.verifier((select total_ttc from caisse_tickets where numero = 1) = 10, 'la vente d''origine est intacte');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'avoir' and libelle like '%Erreur de table%'), 'l''avoir est inscrit au journal');
select pg_temp.doit_echouer($$select caisse_avoir_interne('11111111-1111-1111-1111-111111111111', (select id from t_ids where nom = 'v1'), 'encore', 'cb', null, 'X', 'Y')$$, 'annuler deux fois la même vente');
select pg_temp.verifier((select cumul from caisse_tickets where numero = 3) = 15 and (select cumul_abs from caisse_tickets where numero = 3) = 35, 'grand total perpétuel (net 15 €, absolu 35 €)');

-- ------------------------------------------------------------------ 4 et 5. Journal sécurisé et chaînage
select pg_temp.doit_echouer($$update caisse_journal set libelle = 'rien' where numero = 1$$, 'modifier le journal');
select pg_temp.doit_echouer($$delete from caisse_journal$$, 'effacer le journal');
select pg_temp.doit_echouer($$update caisse_secrets set cle = gen_random_bytes(32)$$, 'changer la clé de signature');
select pg_temp.doit_echouer($$delete from caisse_secrets$$, 'supprimer la clé de signature');
select pg_temp.doit_echouer($$update caisse_environnement set nom = 'production'$$, 'changer l''environnement');
select pg_temp.verifier((caisse_verifier_interne('11111111-1111-1111-1111-111111111111')->>'ok')::boolean, 'vérification d''intégrité : tout est valide');

-- ------------------------------------------------------------------ 6. Clôtures figées, archives (7)
select caisse_creer_cloture('11111111-1111-1111-1111-111111111111', 'jour', current_date - 40, current_date - 40);
select caisse_creer_cloture('11111111-1111-1111-1111-111111111111', 'mois', date_trunc('month', current_date - 40)::date, (date_trunc('month', current_date - 40) + interval '1 month - 1 day')::date);
select pg_temp.verifier((select count(*) from caisse_clotures) = 2, 'clôtures journalière et mensuelle créées');
select pg_temp.verifier((select totaux ? 'grand_total_periode' and totaux ? 'total_perpetuel' and totaux ? 'exercice_debut' from caisse_clotures where type = 'mois'), 'BOFiP §170 : clôture avec grand total de la période et total perpétuel');
select pg_temp.doit_echouer($$update caisse_clotures set totaux = '{}'$$, 'modifier une clôture');
select pg_temp.doit_echouer($$delete from caisse_clotures$$, 'supprimer une clôture');
select pg_temp.verifier((select count(*) from caisse_archives where type = 'mois') = 1, 'archive mensuelle créée automatiquement avec la clôture');
select pg_temp.verifier((select empreinte = encode(digest(contenu, 'sha256'), 'hex') from caisse_archives where type = 'mois'), 'archive : sha256(contenu) = empreinte');
select pg_temp.verifier((select contenu::jsonb->'notice' ? 'tickets' and contenu::jsonb->>'environnement' = 'test' from caisse_archives where type = 'mois'), 'BOFiP §230 : notice en français jointe à l''archive, environnement indiqué');
select pg_temp.doit_echouer($$update caisse_archives set contenu = '{}'$$, 'modifier une archive');
select pg_temp.doit_echouer($$delete from caisse_archives$$, 'supprimer une archive');
select caisse_creer_cloture('11111111-1111-1111-1111-111111111111', 'annee', date_trunc('year', current_date - 400)::date, (date_trunc('year', current_date - 400) + interval '1 year - 1 day')::date);
select pg_temp.verifier((select (contenu::jsonb ? 'archives_mensuelles') from caisse_archives where type = 'annee'), 'archive annuelle récapitulant les archives mensuelles');
select pg_temp.verifier((select hash_precedent from caisse_archives where numero = 2) = (select hash from caisse_archives where numero = 1), 'archives chaînées');

-- Exercice décalé (juillet → juin) : l'annuelle porte sur l'exercice
update caisse_parametres set mois_debut_exercice = 7 where owner_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.verifier(caisse_debut_exercice('11111111-1111-1111-1111-111111111111', '2026-03-15') = '2025-07-01', 'BOFiP §170 : exercice juillet → juin reconnu');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'parametres' and libelle like '%mois_debut_exercice%'), 'changement de paramètre inscrit au journal sécurisé');
update caisse_parametres set mois_debut_exercice = 1 where owner_id = '11111111-1111-1111-1111-111111111111';

-- ------------------------------------------------------------------ Lignes payées
-- Journée pas ouverte : aucune commande ni article
select pg_temp.doit_echouer($$insert into caisse_commandes (owner_id, libelle) values ('11111111-1111-1111-1111-111111111111', 'X')$$, 'journée pas ouverte : impossible d''ouvrir une table');
select set_config('caisse.sans_controle_service', 'on', false);   -- la suite insère des commandes directement
insert into caisse_commandes (id, owner_id, libelle, employee_id, statut) values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'Comptoir', '22222222-2222-2222-2222-222222222222', 'payee');
insert into caisse_lignes (id, owner_id, commande_id, libelle, prix, tva, quantite, statut) values
  ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 'Café', 2, 10, 1, 'payee');
select pg_temp.doit_echouer($$update caisse_lignes set prix = 0 where id = '44444444-4444-4444-4444-444444444444'$$, 'changer le prix d''une ligne payée');
select pg_temp.doit_echouer($$update caisse_lignes set statut = 'annulee' where id = '44444444-4444-4444-4444-444444444444'$$, 'annuler une ligne payée');
select pg_temp.doit_echouer($$delete from caisse_lignes where id = '44444444-4444-4444-4444-444444444444'$$, 'supprimer une ligne payée');

-- ------------------------------------------------------------------ Accès depuis l'appli (rôles Supabase) : lecture seule, rien sans session
set role authenticated;
select pg_temp.doit_echouer($$insert into caisse_tickets select * from caisse_tickets limit 1$$, 'insérer un ticket directement (rôle authenticated)');
select pg_temp.doit_echouer($$update caisse_tickets set motif = 'x'$$, 'modifier un ticket (rôle authenticated)');
select pg_temp.doit_echouer($$delete from caisse_journal$$, 'effacer le journal (rôle authenticated)');
select pg_temp.doit_echouer($$select * from caisse_secrets$$, 'lire la clé de signature (rôle authenticated)');
select pg_temp.doit_echouer($$select caisse_creer_ticket('11111111-1111-1111-1111-111111111111', 'vente', '[]', '[]', 0, null, '', '', null, '', 0)$$, 'créer un ticket sans passer par la caisse (rôle authenticated)');
reset role;
set role anon;
select pg_temp.doit_echouer($$select * from caisse_tickets$$, 'lire les tickets sans être connecté (rôle anon)');
select pg_temp.doit_echouer($$select caisse_export_fiscal('2000-01-01', '2100-01-01')$$, 'exporter sans être connecté (rôle anon)');
reset role;

-- ------------------------------------------------------------------ Détection d'une falsification faite « par-dessous » (administrateur de la base)
alter table caisse_tickets disable trigger caisse_tickets_inalterable;
update caisse_tickets set total_ttc = 1 where numero = 2;
alter table caisse_tickets enable trigger caisse_tickets_inalterable;
select pg_temp.verifier(not (caisse_verifier_interne('11111111-1111-1111-1111-111111111111')->>'ok')::boolean
  and (caisse_verifier_interne('11111111-1111-1111-1111-111111111111')->'erreurs')::text like '%Ticket n°2%', 'falsification du ticket n°2 détectée par la vérification');

-- ------------------------------------------------------------------ Attestation : chaque génération est tracée au journal
select caisse_attestation_generee('15.0', 'abc', true);
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'attestation' and libelle like '%PROJET%15.0%'), 'attestation générée inscrite au journal (version, projet)');

-- ------------------------------------------------------------------ Contrôle mensuel automatique (code secret)
update caisse_parametres set email = 'controle@exemple.fr' where owner_id = '11111111-1111-1111-1111-111111111111';
select set_config('test.code', caisse_controle_nouveau_code('11111111-1111-1111-1111-111111111111'), false);
select pg_temp.doit_echouer($$select caisse_controle_mensuel('mauvais-code', '{}')$$, 'contrôle mensuel avec un mauvais code');
select pg_temp.verifier((select (r::jsonb->>'destinataire') = 'controle@exemple.fr' and jsonb_array_length(r::jsonb->'controles') >= 10
  and exists (select 1 from jsonb_array_elements(r::jsonb->'controles') x where x->>'point' like 'Verrous%' and (x->>'ok')::boolean)
  from caisse_controle_mensuel(current_setting('test.code'), '{"ok": true, "reussis": 50, "echecs": 0}') r),
  'contrôle mensuel : destinataire, verrous actifs, 10 points contrôlés');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'controle_mensuel'), 'contrôle mensuel inscrit au journal');
-- Un verrou désactivé est signalé
alter table caisse_journal disable trigger caisse_journal_inalterable;
select pg_temp.verifier((select exists (select 1 from jsonb_array_elements(r::jsonb->'controles') x where x->>'point' like 'Verrous%' and not (x->>'ok')::boolean and x->>'detail' like '%caisse_journal%')
  from caisse_controle_mensuel(current_setting('test.code'), '{"ok": true}') r), 'contrôle mensuel : verrou désactivé détecté');
alter table caisse_journal enable trigger caisse_journal_inalterable;

-- ------------------------------------------------------------------ Fin de journée à la fermeture du soir (clôture Z immédiate)
select set_config('test.j0', caisse_jour_naturel('11111111-1111-1111-1111-111111111111', now())::text, false);
select pg_temp.verifier(caisse_jour('11111111-1111-1111-1111-111111111111', now()) = current_setting('test.j0')::date, 'avant la fermeture : ventes sur la journée en cours');
select caisse_fin_de_journee('11111111-1111-1111-1111-111111111111', current_setting('test.j0')::date, 'Léa M', 'iPad test');
select pg_temp.verifier(exists (select 1 from caisse_clotures where type = 'jour' and debut = current_setting('test.j0')::date), 'fin de journée : clôture Z de la journée créée tout de suite');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'fin_de_journee'), 'fin de journée inscrite au journal');
select pg_temp.verifier(caisse_jour('11111111-1111-1111-1111-111111111111', now()) = current_setting('test.j0')::date + 1, 'après la clôture Z : les ventes passent sur la journée suivante');
insert into t_ids select 'v3', (caisse_creer_ticket('11111111-1111-1111-1111-111111111111', 'vente', '[{"libelle":"Café","prix":2,"tva":10,"quantite":1,"montant":2}]',
  '[{"mode":"cb","montant":2}]', 0, null, 'Léa M', 'iPad test', null, '', 0)).id;
select pg_temp.verifier((select jour from caisse_tickets where id = (select id from t_ids where nom = 'v3')) = current_setting('test.j0')::date + 1, 'vente après la fermeture : hors du Z déjà figé');
select pg_temp.verifier((caisse_fin_de_journee('11111111-1111-1111-1111-111111111111', current_setting('test.j0')::date + 1, 'X', 'Y')).id is null
  and not exists (select 1 from caisse_clotures where type = 'jour' and debut = current_setting('test.j0')::date + 1), 'une seule fin de journée par date (pas de Z en avance)');

-- ------------------------------------------------------------------ Tables vides libérées à la fin de journée
insert into caisse_commandes (owner_id, libelle) values ('11111111-1111-1111-1111-111111111111', 'Vide');
select pg_temp.verifier(caisse_liberer_tables_vides('11111111-1111-1111-1111-111111111111', 'Léa M', 'iPad test') >= 1, 'fin de journée : des tables vides à libérer');
select pg_temp.verifier(not exists (select 1 from caisse_commandes where libelle = 'Vide' and statut = 'ouverte'), 'fin de journée : les tables vides sont libérées');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'tables_liberees'), 'tables libérées inscrites au journal');

-- ------------------------------------------------------------------ 8. Export complet
select pg_temp.verifier((select (e::jsonb ?& array['tickets', 'journal', 'clotures', 'archives', 'fermetures', 'ouvertures', 'etablissement', 'verification', 'empreinte_export_sha256'])
  from caisse_export_fiscal('2000-01-01', '2100-01-01') e), 'export fiscal complet (tickets, journal, clôtures, archives, fermetures, ouvertures, vérification)');

-- ------------------------------------------------------------------ 9. Dossier pour un contrôle fiscal (caisse_v22.sql)
select pg_temp.verifier((select (d::jsonb ?& array['export', 'archives', 'verification', 'periode'])
    and jsonb_array_length(d::jsonb->'archives') = (select count(*) from caisse_archives)
    and (d::jsonb->'export') ?& array['tickets', 'journal', 'clotures', 'empreinte_export_sha256']
    and (d::jsonb->'archives'->0) ? 'contenu'
  from caisse_dossier_controle() d), 'dossier de contrôle : export complet, toutes les archives (contenu), vérification');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'dossier_controle'), 'dossier de contrôle inscrit au journal');
-- Un manager de l'espace gérant sans le droit : refusé ; avec le droit coché : accepté
insert into employees (id, owner_id, user_id, first_name, last_name, access_level) values
  ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', 'Max', 'Durand', 'manager') on conflict do nothing;
select set_config('test.admin', 'non', false); select set_config('test.uid', '44444444-4444-4444-4444-444444444444', false);
select pg_temp.doit_echouer($$select caisse_dossier_controle()$$, 'dossier de contrôle par un manager sans le droit « Contrôle fiscal »');
select pg_temp.verifier(not (caisse_dossier_infos()::jsonb->>'acces')::boolean, 'onglet Contrôle fiscal caché pour un manager sans le droit');
insert into caisse_profils_droits (owner_id, profil, droits) values ('11111111-1111-1111-1111-111111111111', 'manager', array['encaisser', 'controle_fiscal'])
  on conflict (owner_id, profil) do update set droits = excluded.droits;
select pg_temp.verifier(caisse_dossier_controle()::jsonb ? 'export', 'dossier de contrôle par un manager avec le droit « Contrôle fiscal »');
select pg_temp.verifier(exists (select 1 from caisse_journal where code = 'dossier_controle' and employe_nom = 'Max D'), 'dossier de contrôle : nom du manager inscrit au journal');
delete from caisse_profils_droits where profil = 'manager';
select set_config('test.admin', '', false); select set_config('test.uid', '', false);
-- Depuis la caisse (iPad) : avec le code personnel et le droit
insert into caisse_appareils (id, owner_id, nom, token_hash) values ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'iPad test', caisse_sha('jeton-test')) on conflict do nothing;
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values ('55555555-5555-5555-5555-555555555555', '33333333-3333-3333-3333-333333333333', caisse_sha('op-test'), now() + interval '1 hour');
select pg_temp.doit_echouer($$select caisse_dossier_controle_caisse('jeton-test', 'op-test')$$, 'dossier depuis la caisse par un profil sans le droit');
insert into caisse_employe_profil (employee_id, owner_id, profil) values ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'administrateur')
  on conflict (employee_id) do update set profil = excluded.profil;
select pg_temp.verifier(caisse_dossier_controle_caisse('jeton-test', 'op-test')::jsonb ? 'export', 'dossier depuis la caisse par un administrateur (droit par défaut)');
set role anon;
select pg_temp.doit_echouer($$select caisse_dossier_controle()$$, 'dossier de contrôle sans être connecté (rôle anon)');
select pg_temp.doit_echouer($$select caisse_dossier_interne('11111111-1111-1111-1111-111111111111', null, null, '', '')$$, 'appeler directement la fonction interne du dossier (rôle anon)');
reset role;

\echo
\echo '=== TOUS LES TESTS FISCAUX SONT PASSÉS ==='
