-- Reprise de l'ancien projet : 40 clients fictifs, dont 5 de démonstration. Base de TEST uniquement.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
\i supabase/fideles_import.sql
reset role; select je(null);
insert into auth.users (id, email) values ('d0000000-0000-0000-0000-000000000001', 'gerant-d@exemple.fr'); insert into etablissements (owner_id, nom, statut) values ('d0000000-0000-0000-0000-000000000001', 'D', 'interne');
create temp table src as select ('d1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid id, i from generate_series(1, 40) i;
create temp table mv as select gen_random_uuid() id, s.id client_id, case when g % 4 = 0 then -10 else (s.i * g) % 97 + 1 end points, case when g % 4 = 0 then 'cadeau' else 'achat' end motif, 12.5 montant_eur, now() - g * interval '3 days' created_at, 'x' libelle from src s, generate_series(1, 9) g;
create temp table st as select * from (values ('Habitué', 0), ('Fidèle', 150), ('Pilier', 400)) v(nom, seuil);
create temp table x as select jsonb_build_object('reglages', '{"programme_actif":true,"points_par_euro":3,"points_par_visite":0,"abonnement_actif":true,"abonnement_prix":20,"abonnement_boissons":["espresso"],"creneau1_debut":"08:00","creneau1_fin":"10:00","creneau2_actif":true,"creneau2_debut":"15:00","creneau2_fin":"17:00","points_prorata_jour":10,"anniversaire_actif":true,"anniversaire_offre":"x","email_contact":"x@x.fr","alerte_points_avant_statut":50,"happy_actif":false,"happy_debut":"15:00","happy_fin":"17:00","happy_jours":[1,2],"happy_multiplicateur":2,"parrainage_actif":true,"parrainage_points_parrain":50,"parrainage_points_filleul":50,"relance_jours":30,"relance_message":"m","notif_auto_actif":true,"notif_seuil_points":30,"notif_delai_heures":24}'::jsonb,
  'statuts', (select jsonb_agg(to_jsonb(st) || '{"couleur":"#fff"}') from st), 'cadeaux', '[{"libelle":"Dessert","cout_points":100,"actif":true}]'::jsonb,
  'clients', (select jsonb_agg(jsonb_build_object('id', s.id, 'prenom', 'P' || i, 'email', 'p' || i || case when i <= 5 then '@example.com' else '@exemple.fr' end, 'telephone', '06000001' || lpad(i::text, 2, '0'), 'qr_token', md5(i::text), 'cgu_acceptees_le', now(),
     'consent_sms_promo', false, 'created_at', now() - interval '20 days', 'code_parrainage', 'C' || i, 'parrain_id', case when i > 20 then (select id from src where i = s.i - 10) end, 'parrainage_recompense', true, 'consent_push_promo', false,
     'statut', (select nom from st where seuil <= (select sum(points) from mv where client_id = s.id and points > 0) order by seuil desc limit 1))) from src s),
  'mouvements_points', (select jsonb_agg(to_jsonb(mv)) from mv),
  'abonnements', (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'client_id', id, 'statut', 'actif', 'debut', current_date, 'fin_periode', current_date + 5, 'created_at', now(), 'execution_immediate', true)) from src where i % 7 = 0),
  'cafes_abonnement', '[]'::jsonb, 'changements_statut', '[]'::jsonb, 'annonces', '[]'::jsonb, 'pre_inscriptions', '[]'::jsonb, 'bons_ticket', '[]'::jsonb) d;
create temp table res as select fid.importer('d0000000-0000-0000-0000-000000000001', 'reprise', (select d from x)) r;
select v((r->>'clients')::int = 35 and (r->>'clients_exemples_ignores')::int = 5, 'clients repris, démonstration laissée de côté') from res;
select v((r->>'points')::bigint = (select sum(points) from mv m join src s on s.id = m.client_id where s.i > 5) and (r->>'abonnements')::int = 5, 'points et abonnements identiques') from res;
select v((select count(*) from fid_changements_statut where owner_id = 'd0000000-0000-0000-0000-000000000001') = 0, 'aucune fausse alerte de statut');
select v((select count(*) from fid_clients where owner_id = 'd0000000-0000-0000-0000-000000000001' and parrain_id is not null) = 20, 'parrains conservés');
select refuse($$select fid.importer('d0000000-0000-0000-0000-000000000001', 'reprise', '{}')$$, 'une seconde reprise est refusée');
select v((select points_par_euro from fid_reglages where code = 'reprise') = 3 and (select points_par_euro from fid_reglages where code = 'chez-b') = 1, 'réglages repris, les autres restaurants intacts');
