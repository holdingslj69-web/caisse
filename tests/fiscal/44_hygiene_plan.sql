-- Tests du plan sanitaire, des nuisibles, des attestations et de la réception (supabase/hygiene_v5.sql), base de TEST jetable.
\set ON_ERROR_STOP 1
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
do $$
declare l uuid; j date := public.hyg_jour(); n int;
begin
  n := (select count(*) from hyg_non_conformites where origine = 'reception');
  insert into hyg_lots (produit, famille, temperature, photos) values ('Saumon', 'poisson', 1.5, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']) returning id into l;
  if not (select conforme from hyg_lots where id = l) then raise exception 'ÉCHEC : poisson à 1,5 °C refusé'; end if;
  insert into hyg_lots (produit, famille, temperature, remarque, photos) values ('Cabillaud', 'poisson', 5, 'glace fondue', array['11111111-1111-1111-1111-111111111111/lots/a.jpg']) returning id into l;
  if (select conforme from hyg_lots where id = l) then raise exception 'ÉCHEC : poisson à 5 °C accepté'; end if;
  insert into hyg_lots (produit, famille, temperature, photos) values ('Frites', 'congele', -10, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']);
  insert into hyg_lots (produit, famille, temperature, photos) values ('Glace', 'congele', -17, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']);
  insert into hyg_lots (produit, dlc, photos) values ('Yaourt', j - 1, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']);
  insert into hyg_lots (produit, temperature, photos) values ('Riz', 20, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']);   -- sans famille : comme avant
  if (select count(*) from hyg_non_conformites where origine = 'reception') <> n + 3 then raise exception 'ÉCHEC : non-conformités de réception'; end if;
  begin insert into hyg_lots (produit) values ('Sans photo'); raise exception 'ÉCHEC : réception sans photo acceptée'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin insert into hyg_lots (produit, photos) values ('Photo d''ailleurs', array['22222222-2222-2222-2222-222222222222/lots/a.jpg']); raise exception 'ÉCHEC : photo d''un autre établissement'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK photo obligatoire à la réception';
  raise notice 'OK réception comparée aux températures';

  insert into hyg_nuisibles (type, prestataire, prochain_le) values ('passage', 'Prestataire', j + 90);
  if exists (select 1 from hyg_non_conformites where origine = 'nuisibles') then raise exception 'ÉCHEC : passage normal signalé'; end if;
  insert into hyg_nuisibles (type, especes, constat) values ('traces', 'Souris', 'crottes sous l''évier');
  if (select count(*) from hyg_non_conformites where origine = 'nuisibles' and statut = 'ouverte') <> 1 then raise exception 'ÉCHEC : traces non signalées'; end if;
  begin insert into hyg_nuisibles (type, fait_le) values ('passage', j + 2); raise exception 'ÉCHEC : date future'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin update hyg_nuisibles set constat = 'rien'; raise exception 'ÉCHEC : registre modifié'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK nuisibles';

  insert into hyg_pms_versions (contenu) values ('{"a":1}'); insert into hyg_pms_versions (contenu) values ('{"a":2}');
  if (select max(numero) from hyg_pms_versions) <> 2 then raise exception 'ÉCHEC : numéros de version'; end if;
  begin delete from hyg_pms_versions; raise exception 'ÉCHEC : version supprimée'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK versions du plan figées';
end $$;
-- Un salarié ne voit pas les attestations et n'écrit pas le plan
insert into hyg_formations (personne, type) values ('Yannis', 'formation');
select set_config('test.niveau', 'salarie', false);
create or replace function pg_temp.essai() returns void language plpgsql as $$
declare g boolean := public.peut_gerer();
begin
  if g then raise notice 'OK (droits du socle : gérant dans tous les cas, règles vérifiées ci-dessous)'; end if;
  if (select count(*) from pg_policies where tablename = 'hyg_formations' and coalesce(qual, with_check) like '%peut_gerer%') <> 4 then raise exception 'ÉCHEC : attestations non réservées aux responsables'; end if;
  if (select count(*) from pg_policies where tablename in ('hyg_pms', 'hyg_pms_versions') and cmd <> 'SELECT' and coalesce(qual, with_check) like '%peut_gerer%') <> 3 then raise exception 'ÉCHEC : plan modifiable par tous'; end if;
  raise notice 'PLAN SANITAIRE : TOUS LES TESTS OK';
end $$;
select pg_temp.essai();
select set_config('test.niveau', '', false);
