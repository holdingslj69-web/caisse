-- Tests de l'appli Hygiène (supabase/hygiene_v1.sql), dans une base de TEST jetable.
-- Prérequis : 00_socle_supabase.sql, puis acces_v1.sql et hygiene_v1.sql.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
-- Imitation de Schedule : niveau de la personne connectée
create or replace function public.mon_niveau() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.niveau', true), ''), 'proprietaire') $$;

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@test'), ('22222222-2222-2222-2222-222222222222', 'b@test') on conflict do nothing;
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);

do $$
declare m json; eq uuid; t uuid; n int; l uuid; ok boolean;
begin
  -- Premier passage : réglages par défaut
  m := public.hyg_moi();
  if (select count(*) from hyg_equipements) <> 4 or (select count(*) from hyg_taches) <> 10 then raise exception 'ÉCHEC : réglages par défaut'; end if;
  m := public.hyg_moi();   -- second passage : rien en double
  if (select count(*) from hyg_equipements) <> 4 then raise exception 'ÉCHEC : réglages en double'; end if;
  raise notice 'OK réglages par défaut (4 équipements, 10 tâches)';

  -- Relevé conforme
  select id into eq from hyg_equipements where nom = 'Frigo du passe';
  insert into hyg_releves (equipement_id, valeur) values (eq, 2.8);
  select conforme into ok from hyg_releves order by cree_le desc limit 1;
  if not ok then raise exception 'ÉCHEC : 2,8 °C devrait être conforme'; end if;
  if (select count(*) from hyg_non_conformites) <> 0 then raise exception 'ÉCHEC : non-conformité en trop'; end if;
  if (select par_nom from hyg_releves limit 1) <> 'Gérant' then raise exception 'ÉCHEC : nom du gérant'; end if;
  raise notice 'OK relevé conforme, nom noté';

  -- Relevé hors plage → non-conformité ouverte ; avec action → traitée
  insert into hyg_releves (equipement_id, valeur) values (eq, 6.5);
  if (select count(*) from hyg_non_conformites where statut = 'ouverte' and origine = 'temperature') <> 1 then raise exception 'ÉCHEC : NC ouverte attendue'; end if;
  insert into hyg_releves (equipement_id, valeur, action) values (eq, 7, 'Porte refermée, produits contrôlés');
  if (select count(*) from hyg_non_conformites where statut = 'traitee' and traitee_le is not null) <> 1 then raise exception 'ÉCHEC : NC traitée attendue'; end if;
  raise notice 'OK hors plage → non-conformité';

  -- Le registre ne se modifie pas
  begin update hyg_releves set valeur = 3; raise exception 'ÉCHEC : modification acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin delete from hyg_releves; raise exception 'ÉCHEC : suppression acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK registre non modifiable';

  -- Nettoyage : une fois par jour et par tâche
  select id into t from hyg_taches where libelle = 'Trancheuse';
  insert into hyg_nettoyages (tache_id) values (t);
  begin insert into hyg_nettoyages (tache_id) values (t); raise exception 'ÉCHEC : nettoyage en double';
  exception when unique_violation then null; end;
  if (select tache_libelle from hyg_nettoyages limit 1) <> 'Trancheuse' then raise exception 'ÉCHEC : libellé recopié'; end if;
  raise notice 'OK nettoyage';

  -- Réception non conforme → non-conformité ; étiquette DLC reliée au lot
  insert into hyg_lots (produit, fournisseur, numero_lot, dlc, temperature, conforme, remarque, photos)
    values ('Saumon frais', 'Pomona', 'SAU-118', current_date + 3, 9, false, 'Arrivé à 9 °C', array[public.mon_etablissement()::text || '/lots/a.jpg']) returning id into l;
  if (select count(*) from hyg_non_conformites where origine = 'reception') <> 1 then raise exception 'ÉCHEC : NC de réception'; end if;
  insert into hyg_etiquettes (produit, dlc, lot_id) values ('Rillettes de saumon', now() + interval '3 days', l);
  raise notice 'OK réception et étiquette';

  -- Non-conformité : clôture seulement avec une action ; constat figé ; pas de réouverture
  begin update hyg_non_conformites set statut = 'traitee' where statut = 'ouverte' and origine = 'temperature'; raise exception 'ÉCHEC : clôture sans action';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  update hyg_non_conformites set statut = 'traitee', action_corrective = 'Joint changé', constat = 'falsifié' where statut = 'ouverte' and origine = 'temperature';
  if exists (select 1 from hyg_non_conformites where constat = 'falsifié') then raise exception 'ÉCHEC : constat modifié'; end if;
  begin update hyg_non_conformites set statut = 'ouverte' where origine = 'temperature' and action_corrective = 'Joint changé'; raise exception 'ÉCHEC : réouverture';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin delete from hyg_non_conformites; raise exception 'ÉCHEC : suppression NC';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK non-conformités';

  -- Un autre établissement ne peut pas relever sur nos frigos
  perform set_config('test.owner', '22222222-2222-2222-2222-222222222222', true);
  begin insert into hyg_releves (equipement_id, valeur) values (eq, 2); raise exception 'ÉCHEC : frigo d''un autre établissement';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  perform set_config('test.owner', '11111111-1111-1111-1111-111111111111', true);
  raise notice 'OK cloisonnement des établissements';

  -- Accès par défaut : l'hygiène pour toute l'équipe, pas l'espace gérant
  if not public.acces_defaut('employee', 'hygiene') or public.acces_defaut('employee', 'gestion') then raise exception 'ÉCHEC : accès par défaut'; end if;
  raise notice 'OK accès par défaut';
  raise notice 'HYGIÈNE : TOUS LES TESTS OK';
end $$;
