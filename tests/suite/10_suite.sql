-- Trois restaurants : A paie Hygiène seule, B paie Brigade, le Bistrot est « interne ». Base LOCALE de test uniquement.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
create or replace function pg_temp.verifier(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'ÉCHEC : %', m; end if; raise notice 'OK  %', m; end $$;
create or replace function pg_temp.refuse(q text, comme text, m text) returns void language plpgsql as $$
declare e text := ''; begin begin execute q; exception when others then e := sqlerrm; end;
  perform pg_temp.verifier(e ilike comme, m || case when e ilike comme then '' else ' (reçu : ' || coalesce(nullif(e, ''), 'accepté') || ')' end); end $$;
create or replace function pg_temp.moi(u text) returns void language sql as $$ select set_config('test.uid', u, false) $$;
\set A '''a0000000-0000-0000-0000-00000000000a'''
\set B '''b0000000-0000-0000-0000-00000000000b'''
\set I '''c0000000-0000-0000-0000-00000000000c'''
insert into auth.users (id, email) values (:A, 'a@exemple.fr'), (:B, 'b@exemple.fr'), (:I, 'bistrot@exemple.fr'), ('a0000000-0000-0000-0000-0000000000a1', 'sal@exemple.fr');
grant usage on schema storage to authenticated; grant select, insert, delete on storage.objects to authenticated;
insert into etablissements (owner_id, nom, statut) values (:I, 'Le Bistrot', 'interne');
set role authenticated;
select pg_temp.moi(:A); select public.etablissement_creer('Chez A', 'x', 'x'); select public.suite_identite('{"enseigne":"Chez A","siret":"123 456 789 01234"}');
select pg_temp.moi(:B); select public.etablissement_creer('Chez B', 'x', 'x');
reset role;
-- Fin de l'essai pour les deux ; A paie Hygiène, B paie Brigade. Pas d'abonnement Schedule.
update etablissements set essai_jusqu = current_date - 30 where owner_id in (:A, :B);
select public.suite_paiement('e1', 'x', :A, array['hygiene'], 's1', current_date + 30), public.suite_paiement('e2', 'x', :B, array['brigade'], 's2', current_date + 30);

-- ------------------------------------------------------------------ Ce qui est payé marche, le reste est fermé
set role authenticated; select pg_temp.moi(:A);
select public.hyg_moi();
select pg_temp.verifier((select count(*) from hyg_equipements) = 4, 'A (Hygiène) : le module s''ouvre avec ses réglages de départ');
insert into employees (first_name, last_name, user_id) values ('Ana', 'A', 'a0000000-0000-0000-0000-0000000000a1');
select pg_temp.verifier((select count(*) from employees) = 1, 'A (Hygiène seule) : peut créer son équipe sans payer Schedule');
select pg_temp.refuse('insert into shifts (employee_id, day, start_time, end_time) select id, current_date, ''10:00'', ''12:00'' from employees', 'ABONNEMENT:%', 'A : le planning reste fermé sans Schedule');
select pg_temp.refuse('insert into brigade_docs (owner_id, col, id, data) values (auth.uid(), ''x'', ''1'', ''{}'')', 'ABONNEMENT:%', 'A : Brigade fermée');
select pg_temp.refuse('select public.carte_moi()', 'ABONNEMENT:%', 'A : La Carte fermée');
select pg_temp.refuse('select public.macom_moi()', 'ABONNEMENT:%', 'A : Ma Com'' fermée');
select pg_temp.refuse('insert into storage.objects (bucket_id, name) values (''ged'', auth.uid() || ''/2026/12/x.pdf'')', '%row-level security%', 'A : aucun fichier dans Documents');
insert into storage.objects (bucket_id, name) values ('hygiene', auth.uid() || '/registre/x.jpg');
select pg_temp.verifier(true, 'A : photos d''Hygiène acceptées');
select pg_temp.verifier(not public.acces_appli('caisse') and not public.acces_appli('site') and public.acces_appli('hygiene'), 'Clients : ni caisse ni site');
select pg_temp.refuse('insert into verbatim_reunions (owner_id, user_id, titre) values (auth.uid(), auth.uid(), ''x'')', '%row-level security%', 'Clients : Verbatim fermé');
select pg_temp.moi(:B);
select public.brigade_moi();
insert into brigade_docs (owner_id, col, id, data) values (auth.uid(), 'fournisseurs', 'f1', '{"nom":"Metro"}');
select pg_temp.verifier((select count(*) from brigade_docs) = 1, 'B (Brigade) : les factures s''enregistrent');
select pg_temp.refuse('select public.hyg_moi()', 'ABONNEMENT:%', 'B : Hygiène fermée');

-- ------------------------------------------------------------------ Séparation, dans toutes les tables
do $$ declare t text; n bigint; f text[] := '{}'; k int := 0; begin
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'owner_id' and x.table_type = 'BASE TABLE' loop
    k := k + 1; begin execute format('select count(*) from public.%I where owner_id <> auth.uid()', t) into n; if n > 0 then f := f || t; end if; exception when insufficient_privilege then null; end;
  end loop;
  perform pg_temp.verifier(cardinality(f) = 0, format('Séparation : B ne lit rien des autres (%s tables)%s', k, case when cardinality(f) > 0 then ' FUITE ' || array_to_string(f, ', ') else '' end));
end $$;
select pg_temp.verifier(coalesce(public.caisse_infos_legales()::text, '') not like '%Chez A%', 'Identité : B ne voit pas celle de A');
select pg_temp.verifier(public.suite_export('brigade')::text like '%Metro%' and public.suite_export('hygiene')::text not like '%Chambre froide%', 'Export : ses données, jamais celles d''un autre');
select pg_temp.moi(:A);
select pg_temp.verifier(public.caisse_infos_legales()->>'siret' = '12345678901234', 'Identité : A retrouve la sienne (dossier de contrôle)');
select pg_temp.verifier(public.suite_export('hygiene')::text not like '%sonde_cle%', 'Export : jamais les clés des sondes');
select pg_temp.moi('a0000000-0000-0000-0000-0000000000a1');
select pg_temp.refuse('select public.suite_export(''hygiene'')', 'Réservé%', 'Export : refusé à un salarié');
select pg_temp.refuse('select public.suite_ia_compter()', 'Accès refusé%', 'IA : refusée à un salarié sans accès');
select set_config('test.uid', '', false); set role anon;
select pg_temp.verifier(public.caisse_infos_legales() is null, 'Identité : rien pour un visiteur dès qu''il y a des clients');

-- ------------------------------------------------------------------ IA : compteur
reset role; insert into suite_ia values (:B, date_trunc('month', now() at time zone 'Europe/Paris')::date, 399);
set role authenticated; select pg_temp.moi(:B);
select pg_temp.verifier((public.suite_ia_compter()->>'nombre')::int = 400, 'IA : chaque lecture est comptée');
select pg_temp.refuse('select public.suite_ia_compter()', 'IA_LIMITE:%', 'IA : arrêt à la limite du mois');
reset role; select public.suite_paiement('e3', 'x', :B, array['iaplus'], 's3', current_date + 30);
set role authenticated; select pg_temp.moi(:B);
select pg_temp.verifier((public.suite_ia_compter()->>'nombre')::int = 401 and (public.suite_ia_etat()->>'limite')::int = 800, 'IA : « Plus d''IA » payé, 400 de plus');
select pg_temp.moi(:A); select pg_temp.verifier((public.suite_ia_etat()->>'limite')::int = 400, 'IA : l''option de B ne profite pas à A');

-- ------------------------------------------------------------------ Module arrêté : on lit et on exporte, on n'ajoute plus
reset role; update suite_abonnements set actif_jusqu = current_date - 8 where owner_id = :A;
set role authenticated; select pg_temp.moi(:A);
select public.hyg_moi();
select pg_temp.verifier((select count(*) from hyg_equipements) = 4 and json_typeof(public.suite_export('hygiene')) = 'object', 'Module arrêté : le registre se lit et s''exporte toujours');
select pg_temp.refuse('insert into hyg_equipements (owner_id, nom, min_c, max_c) values (auth.uid(), ''Frigo 5'', 0, 3)', 'ABONNEMENT:%', 'Module arrêté : plus d''ajout');

-- ------------------------------------------------------------------ Le Bistrot ne change pas
select pg_temp.moi(:I);
select public.hyg_moi(); select public.macom_moi(); select public.ged_moi();
select pg_temp.verifier((public.carte_moi()->>'caisse')::boolean and public.acces_appli('caisse') and public.acces_appli('site') and public.acces_appli('verbatim'), 'Le Bistrot : tout reste ouvert, caisse comprise');
select pg_temp.verifier((public.suite_ia_compter()->>'nombre') is null, 'Le Bistrot : pas de compteur d''IA');
insert into brigade_docs (owner_id, col, id, data) values (auth.uid(), 'x', '1', '{}');

-- ------------------------------------------------------------------ Client parti : effacement complet, jamais là où il y a le Bistrot
reset role; select set_config('test.uid', '', false);
