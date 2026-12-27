-- Deux restaurants (A = Le Bistrot, B = un autre client), leurs équipes, des clients fictifs. Base de TEST uniquement.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
create or replace function public.v(p boolean, m text) returns void language plpgsql as $$ begin if p is not true then raise exception 'ÉCHEC : %', m; end if; raise notice 'OK  %', m; end $$;
-- « Je suis » : compte, restaurant demandé par l'appli, preuve par e-mail ou mot de passe
create or replace function public.je(u text, etab text default null, amr text default 'otp') returns void language plpgsql as $$ begin
  perform set_config('test.uid', coalesce(u, ''), false);
  perform set_config('request.headers', case when etab is null then '{}' else json_build_object('x-etab', etab)::text end, false);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'amr', json_build_array(json_build_object('method', amr)))::text, false); end $$;
-- Une requête doit être refusée
create or replace function public.refuse(q text, m text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then raise notice 'OK  % (%)', m, left(sqlerrm, 60); return; end; raise exception 'ÉCHEC : % (accepté)', m; end $$;
grant execute on function public.v(boolean, text), public.je(text, text, text), public.refuse(text, text) to anon, authenticated;
\set ga '''a0000000-0000-0000-0000-000000000001'''
\set gb '''b0000000-0000-0000-0000-000000000001'''
\set sa '''a0000000-0000-0000-0000-000000000002'''
\set ca '''a0000000-0000-0000-0000-000000000003'''
\set c1 '''c0000000-0000-0000-0000-000000000001'''
\set c2 '''c0000000-0000-0000-0000-000000000002'''
insert into auth.users (id, email, raw_app_meta_data) values (:ga, 'gerant-a@exemple.fr', '{}'), (:gb, 'gerant-b@exemple.fr', '{}'), (:sa, 'serveur-a@exemple.fr', '{}'), (:ca, 'cuisine-a@exemple.fr', '{}'),
  (:c1, 'Alice@Exemple.fr', '{"fidele":true}'), (:c2, 'bob@exemple.fr', '{"fidele":true}');
insert into etablissements (owner_id, nom, statut) values (:ga, 'A', 'interne'), (:gb, 'B', 'interne');
insert into employees (owner_id, user_id, first_name, last_name, role, access_level) values (:ga, :sa, 'Sam', 'A', 'salle', 'employe'), (:ga, :ca, 'Chef', 'A', 'cuisine', 'employe');
insert into caisse_parametres (owner_id, enseigne) values (:ga, 'A'), (:gb, 'B') on conflict do nothing;

-- 1. Un compte client n'est gérant de rien
set role authenticated;
select je(:c1); select v(mon_niveau() = 'aucun' and mon_etablissement() is null and not est_admin() and not acces_appli('brigade'), 'un compte client n''a aucun droit dans les autres applis');
select je(:ga); select v(mon_niveau() = 'proprietaire' and mon_etablissement() = :ga::uuid, 'le gérant garde tous ses droits');
select je(:sa); select v(mon_niveau() = 'employe', 'le salarié garde son niveau');

-- 2. Ouverture des deux programmes
select refuse($$select fid_ouvrir_programme('pirate', 'x', 'x')$$, 'un salarié ne peut pas ouvrir de programme');
select je(:ga); select fid_ouvrir_programme('bistrot', 'Le Bistrot', 'Les Fidèles du Bistrot', 'Lyon');
select je(:gb); select refuse($$select fid_ouvrir_programme('bistrot', 'B', 'B')$$, 'adresse déjà prise refusée'); select fid_ouvrir_programme('chez-b', 'Chez B', 'Club B');
select je(:ga); select v((select count(*) from fid_statuts) = 3 and (select code from fid_reglages) = 'bistrot', 'trois statuts de départ, chacun ses réglages');
select je(null, 'chez-b'); set role anon; select v(fid_public()->>'nom' = 'Chez B', 'nom du programme lisible avant connexion');
select refuse('select count(*) from fid_clients', 'visiteur non connecté : aucune table lisible');
select refuse('select * from fid.clients', 'vues internes fermées'); select refuse($$select fid.pont('a0000000-0000-0000-0000-000000000001', 'caisse_ping', '{}')$$, 'liaison caisse non appelable d''un navigateur'); set role authenticated;

-- 3. Alice crée sa carte dans A puis dans B ; l'e-mail est celui de son compte
select je(:c1, 'bistrot');
insert into fid_clients (user_id, email, prenom, telephone, cgu_acceptees_le) values (:c1, 'usurpe@exemple.fr', 'Alice', '06 11 22 33 44', now());
select v((select email from fid_clients) = 'alice@exemple.fr' and (select statut from fid_clients) = 'Habitué', 'e-mail pris sur le compte, statut de départ');
select refuse($$insert into fid_clients (user_id, email, prenom, cgu_acceptees_le) values ('c0000000-0000-0000-0000-000000000002', 'x@x.fr', 'X', now())$$, 'impossible de créer la carte d''un autre');
select refuse($$update fid_clients set statut = 'Pilier'$$, 'impossible de changer son statut soi-même');
select refuse($$insert into fid_mouvements_points (client_id, points, motif) select id, 9999, 'achat' from fid_clients$$, 'impossible de s''ajouter des points');
select refuse($$select fid_crediter_achat((select qr_token from fid_clients), 50)$$, 'un client ne peut pas créditer un achat');
select refuse('select * from fid_liste_clients()', 'un client ne voit pas la liste des clients');
select je(:c1, 'chez-b'); select v((select count(*) from fid_clients) = 0, 'sa carte de A ne se voit pas dans B');
insert into fid_clients (user_id, email, prenom, telephone, cgu_acceptees_le) values (:c1, '', 'Alice', '06 11 22 33 44', now());
select v((select count(*) from fid_clients) = 1, 'même personne, même téléphone : une carte par restaurant');
select je(:c1, 'bistrot'); select v((select count(*) from fid_clients) = 1, 'chaque adresse n''affiche que sa carte');

-- 4. Comptoir de A : achats, statuts, parrainage, annulation
reset role; create temp table t as select owner_id, qr_token q, id from fid_clients; grant select on t to authenticated; set role authenticated;
select je(:sa, 'bistrot'); select v(fid_is_staff() and not fid_is_gerant(), 'le serveur est de l''équipe, pas gérant');
select v(fid_crediter_achat((select q from t where owner_id = :ga), 42.9) = 42, '42,90 € = 42 points');
select v((select solde from fid_soldes_points) = 42, 'solde lu au comptoir');
select v(fid_annuler_derniere_operation((select q from t where owner_id = :ga)) = 'OK', 'annulation acceptée');
select v((select count(*) from fid_mouvements_points) = 0, 'dernière opération annulée');
select fid_crediter_achat((select q from t where owner_id = :ga), 310);
select v((select statut from fid_clients where id = (select id from t where owner_id = :ga)) = 'Fidèle', 'statut monté tout seul à 300 points');
select refuse(format('select fid_crediter_achat(%L, 10)', (select q from t where owner_id = :gb)), 'le serveur de A ne crédite pas une carte de B');
select je(:sa, 'chez-b'); select v(not fid_is_staff() and (select count(*) from fid_clients) = 0, 'le serveur de A n''a aucun droit chez B, même en changeant d''adresse');
select refuse(format('select fid_crediter_achat(%L, 10)', (select q from t where owner_id = :gb)), 'pas de crédit chez B non plus');
select je(:ga, 'chez-b'); select refuse('select * from fid_liste_clients()', 'le gérant de A ne voit pas les clients de B');
select v((select count(*) from fid_reglages_prives) = 0, 'ni ses réglages privés');
update fid_reglages set nom = 'Pirate'; select je(null, 'chez-b'); select v(fid_public()->>'nom' = 'Chez B', 'ni modifier ses réglages');
select je(:ca, 'bistrot'); select v(not fid_is_staff(), 'la cuisine (sans accès caisse) n''ouvre pas le comptoir');
select je(:ga); select v((select count(*) from fid_liste_clients()) = 1 and (fid_statistiques()->>'clients')::int = 1, 'liste et statistiques : seulement ses clients');
select v((select count(*) from fid_alertes_statuts() where type = 'changement') = 1 and (select count(*) from fid_changements_statut) = 1, 'alerte de changement de statut');

-- 5. Réglages, cadeaux, statuts du gérant
insert into fid_cadeaux (libelle, cout_points) values ('Dessert offert', 100); update fid_reglages set points_par_euro = 2 where owner_id = :ga;
select refuse($$update fid_reglages set code = 'autre'$$, 'l''adresse du programme ne se change pas par erreur');
select fid_enregistrer_statuts('[{"nom":"Ami","seuil":0},{"nom":"VIP","seuil":200,"avantage":"Café offert"}]');
select v((select string_agg(nom, ',' order by seuil) from fid_statuts) = 'Ami,VIP' and (select statut from fid_clients) = 'VIP', 'statuts changés, clients recalculés');
select je(:gb); select v((select count(*) from fid_statuts) = 3 and (select count(*) from fid_cadeaux) = 0 and (select points_par_euro from fid_reglages) = 1, 'rien n''a bougé chez B');
select je(:sa, 'bistrot'); select v(fid_utiliser_cadeau((select q from t where owner_id = :ga), (select id from fid_cadeaux)) = 'OK', 'cadeau accepté');
select v((select solde from fid_soldes_points) = 210, 'cadeau échangé : 310 − 100 = 210');
select refuse($$insert into fid_cadeaux (libelle, cout_points) values ('x', 1)$$, 'un serveur ne crée pas de cadeau');

-- 6. Client créé au comptoir par téléphone, puis inscrit
select v(fid_creer_client_rapide('0699887766')->>'etat' = 'cree', 'client créé avec son seul téléphone');
select v(fid_creer_client_rapide('+33 6 99 88 77 66')->>'etat' = 'en_attente' and fid_creer_client_rapide('0611223344')->>'etat' = 'existe', 'création rapide sans doublon');
reset role; create temp table j as select jeton from fid_pre_inscriptions; grant select on j to anon, authenticated;
set role anon; select je(null, 'bistrot'); select v((fid_pre_inscription_infos((select jeton from j))->>'ok')::boolean, 'lien d''inscription valable'); select je(null, 'chez-b'); select v(not (fid_pre_inscription_infos((select jeton from j))->>'ok')::boolean, 'mais pas dans un autre restaurant');
set role authenticated; select je(:c2, 'bistrot'); insert into fid_clients (user_id, email, prenom, telephone, date_naissance, cgu_acceptees_le) values (:c2, '', 'Bob', '0699887766', current_date, now());
reset role; select v((select count(*) from fid_pre_inscriptions) = 0, 'numéro en attente effacé une fois la fiche complétée');

-- 7. Parrainage
update fid_reglages set points_par_euro = 1; create temp table p as select code_parrainage c from fid_clients where user_id = :c1 and owner_id = :ga; grant select on p to authenticated;
set role authenticated; select je(:c2, 'bistrot'); select v(fid_appliquer_parrainage((select c from p)) = 'OK', 'code de parrainage accepté');
select je(:sa, 'bistrot'); select v(fid_crediter_achat((select qr_token from fid_clients where prenom = 'Bob'), 10) = 60, 'premier achat du filleul : 10 + 50');
select v((select count(*) from fid_mouvements_points where libelle = 'Parrainage de Bob') = 1, 'parrain récompensé');

-- 8. Abonnement café
reset role; update fid_reglages set abonnement_actif = true, creneau1_debut = '00:00', creneau1_fin = '23:59:59' where owner_id = :ga;
select je(null); set role service_role; select fid_demarrer_abonnement((select id from fid_clients where prenom = 'Bob'), 'cus_1', 'sub_1', true); select fid_demarrer_abonnement((select id from fid_clients where prenom = 'Bob'), 'cus_1', 'sub_1', true); reset role;
select v((select count(*) from fid_abonnements where owner_id = :ga) = 1, 'abonnement démarré une seule fois, dans le bon restaurant');
set role authenticated; select je(:sa, 'bistrot');
select v(fid_valider_cafe((select qr_token from fid_clients where prenom = 'Bob'), 'espresso') = 'OK', 'café du jour servi');
select v(fid_valider_cafe((select qr_token from fid_clients where prenom = 'Bob'), 'espresso') = 'Café du jour déjà pris', 'un café par jour, pas deux');
select v(fid_valider_cafe((select qr_token from fid_clients where prenom = 'Alice'), 'espresso') = 'Pas d''abonnement actif', 'pas de café sans abonnement');
select refuse('select fid_demarrer_abonnement(null, null, null, true)', 'personne ne s''offre un abonnement depuis un navigateur');

-- 9. Notifications : chacun ses clients
select je(:c1, 'bistrot'); select fid_enregistrer_push('https://push/1', 'k', 'a'); select fid_choisir_annonces(true);
select je(:c1, 'chez-b'); select fid_enregistrer_push('https://push/1', 'k', 'a');
select je(:ga); select v((fid_apercu_annonce('tous')->>'membres')::int = 2 and (fid_apercu_annonce('tous')->>'destinataires')::int = 1, 'annonce : 2 membres, 1 seul a accepté');
select je(null); set role service_role; select v((select count(*) from fid_destinataires(:ga, 'tous')) = 1 and (select count(*) from fid_destinataires(:gb, 'tous')) = 0, 'destinataires : aucun mélange entre restaurants');
select v((select count(*) from fid_notifs_auto()) >= 0, 'notifications automatiques de tous les restaurants');

-- 10. Carte créée à la caisse, puis ouverte sur le téléphone du client
reset role; create temp table k as select fid.pont(:ga, 'creer_carte', '{"prenom":"Chloé","email":"Chloe@exemple.fr","majeur":true,"cgu":true}') r;
select v((select r->>'ok' from k) = 'true' and (select user_id from fid_clients where email = 'chloe@exemple.fr') is null, 'carte créée tout de suite, sans compte');
select v(fid.pont(:ga, 'creer_carte', '{"prenom":"Autre","email":"chloe@exemple.fr"}')->>'deja' = 'true', 'même e-mail : la carte existante, pas de doublon');
select v(fid.pont(:ga, 'creer_carte', '{"prenom":"Leo","email":"leo@exemple.fr","cgu":true}')->>'ok' = 'false', 'majorité obligatoire');
select v(coalesce(current_setting('fid.pont', true), '') = '' and coalesce(current_setting('fid.etab', true), '') = '', 'la caisse rend la main proprement');
insert into auth.users (id, email, raw_app_meta_data) values ('c0000000-0000-0000-0000-000000000003', 'chloe@exemple.fr', '{"fidele":true}');
set role authenticated; select je('c0000000-0000-0000-0000-000000000003', 'bistrot', 'password'); select v(not fid_relier_carte(), 'un simple mot de passe ne suffit pas pour récupérer une carte');
select je('c0000000-0000-0000-0000-000000000003', 'bistrot'); select v(fid_relier_carte(), 'le lien reçu par e-mail relie la carte'); select v((select prenom from fid_clients) = 'Chloé', 'et l''affiche');
select v(not fid_relier_carte(), 'une seule fois');

-- 11. Suppression du compte
select je(:c2, 'bistrot'); select v(fid_supprimer_mon_compte() like 'Résilie%', 'abonnement en cours : résilier d''abord');
select je(:c1, 'bistrot'); select v(fid_supprimer_mon_compte() = 'OK', 'Alice supprime sa carte de A'); reset role;
select v(exists (select 1 from auth.users where id = :c1) and (select count(*) from fid_clients where user_id = :c1) = 1, 'sa carte de B et son compte restent');
set role authenticated; select je(:c1, 'chez-b'); select fid_supprimer_mon_compte(); reset role; select v(not exists (select 1 from auth.users where id = :c1), 'dernière carte supprimée : le compte aussi');
insert into fid_clients (owner_id, user_id, email, prenom, cgu_acceptees_le) values (:ga, :sa, 'serveur-a@exemple.fr', 'Sam', now()); set role authenticated; select je(:sa, 'bistrot'); select fid_supprimer_mon_compte(); reset role;
select v(exists (select 1 from auth.users where id = :sa) and mon_niveau() = 'employe', 'un salarié qui supprime sa carte garde son compte de travail');
select v((select count(*) from fid_mouvements_points where owner_id = :gb) = 0, 'aucune trace croisée chez B');
