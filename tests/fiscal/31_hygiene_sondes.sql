-- Tests des sondes connectées de l'appli Hygiène (supabase/hygiene_v2.sql), dans une base de TEST jetable.
-- Prérequis : 30_hygiene.sql déjà passé (mêmes établissements, équipements par défaut).
\set ON_ERROR_STOP 1
set client_min_messages = notice;
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);

do $$
declare eq uuid; eq2 uuid; c text; c2 text; r json; n int; h int := extract(hour from now() at time zone 'Europe/Paris');
begin
  select id into eq from hyg_equipements where nom = 'Frigo du bar';          -- 0 à 6 °C
  select id into eq2 from hyg_equipements where nom = 'Chambre froide positive'; -- 0 à 4 °C

  -- Clé : créée par un responsable, longue et unique
  c := (public.hyg_sonde_cle(eq, 'nouvelle'))->>'cle';
  c2 := (public.hyg_sonde_cle(eq2, 'nouvelle'))->>'cle';
  if char_length(c) <> 64 or c = c2 then raise exception 'ÉCHEC : clé de sonde'; end if;
  if (public.hyg_sonde_cle(eq, 'voir'))->>'cle' <> c then raise exception 'ÉCHEC : voir la clé'; end if;
  raise notice 'OK clé de sonde';

  -- Clé inconnue refusée ; mesure absurde refusée
  begin perform public.hyg_sonde('cle-bidon-cle-bidon-cle-bidon', 3); raise exception 'ÉCHEC : clé inconnue acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin perform public.hyg_sonde(c, 99); raise exception 'ÉCHEC : mesure absurde acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK refus des clés inconnues et des mesures impossibles';

  -- Une mesure normale : gardée, dernière valeur à jour ; relevé du matin / soir selon l'heure
  r := public.hyg_sonde(c, 3.14);
  if (select count(*) from hyg_sonde_mesures where equipement_id = eq) <> 1 then raise exception 'ÉCHEC : mesure non gardée'; end if;
  if (select sonde_derniere_valeur from hyg_equipements where id = eq) <> 3.1 then raise exception 'ÉCHEC : dernière valeur'; end if;
  select count(*) into n from hyg_releves where equipement_id = eq and source = 'sonde' and par_nom = 'Sonde automatique';
  if (h between 6 and 11 or h >= 17) and n <> 1 then raise exception 'ÉCHEC : relevé automatique attendu (heure %)', h; end if;
  if not (h between 6 and 11 or h >= 17) and n <> 0 then raise exception 'ÉCHEC : relevé automatique hors créneau'; end if;
  -- Juste après : ignorée (une par minute au plus)
  r := public.hyg_sonde(c, 3.2);
  if not coalesce((r->>'ignoree')::boolean, false) then raise exception 'ÉCHEC : mesure trop rapprochée acceptée'; end if;
  raise notice 'OK mesure normale (relevé automatique : %)', case when n = 1 then 'oui' else 'hors créneau' end;

  -- Porte ouverte un instant : 9 °C maintenant, mais 3 °C il y a 20 minutes → pas de non-conformité
  update hyg_equipements set sonde_derniere_le = now() - interval '2 minutes' where id = eq2;
  insert into hyg_sonde_mesures (owner_id, equipement_id, valeur, recu_le) values ('11111111-1111-1111-1111-111111111111', eq2, 3, now() - interval '20 minutes');
  n := (select count(*) from hyg_non_conformites);
  perform public.hyg_sonde(c2, 9);
  if (select count(*) from hyg_non_conformites) <> n then raise exception 'ÉCHEC : alerte pour une porte ouverte un instant'; end if;
  raise notice 'OK pas d''alerte pour une hausse brève';

  -- Trop chaud depuis plus de 15 minutes → relevé hors limites et non-conformité, une seule fois
  delete from hyg_sonde_mesures where equipement_id = eq;   -- le test tourne dans une seule transaction : now() ne bouge pas
  update hyg_equipements set sonde_derniere_le = now() - interval '2 minutes' where id = eq;
  insert into hyg_sonde_mesures (owner_id, equipement_id, valeur, recu_le) values
    ('11111111-1111-1111-1111-111111111111', eq, 8.5, now() - interval '25 minutes'),
    ('11111111-1111-1111-1111-111111111111', eq, 8.9, now() - interval '18 minutes'),
    ('11111111-1111-1111-1111-111111111111', eq, 9.1, now() - interval '8 minutes');
  n := (select count(*) from hyg_non_conformites);
  perform public.hyg_sonde(c, 9.4);
  if (select count(*) from hyg_non_conformites) <> n + 1 then raise exception 'ÉCHEC : non-conformité attendue'; end if;
  if not exists (select 1 from hyg_releves where equipement_id = eq and not conforme and source = 'sonde') then raise exception 'ÉCHEC : relevé hors limites attendu'; end if;
  if (select par_nom from hyg_non_conformites order by cree_le desc, id limit 1) is distinct from 'Sonde automatique'
     and not exists (select 1 from hyg_non_conformites where par_nom = 'Sonde automatique') then raise exception 'ÉCHEC : auteur de la non-conformité'; end if;
  update hyg_equipements set sonde_derniere_le = now() - interval '2 minutes' where id = eq;
  perform public.hyg_sonde(c, 9.6);
  if (select count(*) from hyg_non_conformites) <> n + 1 then raise exception 'ÉCHEC : non-conformité en double'; end if;
  raise notice 'OK alerte quand la température reste mauvaise, sans doublon';

  -- Source d'un relevé saisi à la main : « sonde » impossible, « bluetooth » gardé
  insert into hyg_releves (equipement_id, valeur, source) values (eq2, 2, 'sonde');
  insert into hyg_releves (equipement_id, valeur, source) values (eq2, 2.5, 'bluetooth');
  if exists (select 1 from hyg_releves where equipement_id = eq2 and valeur = 2 and source <> 'manuel') then raise exception 'ÉCHEC : fausse sonde'; end if;
  if not exists (select 1 from hyg_releves where equipement_id = eq2 and valeur = 2.5 and source = 'bluetooth') then raise exception 'ÉCHEC : bluetooth'; end if;
  raise notice 'OK origine des relevés';

  -- Sonde retirée : sa clé ne marche plus
  perform public.hyg_sonde_cle(eq, 'retirer');
  begin perform public.hyg_sonde(c, 3); raise exception 'ÉCHEC : ancienne clé acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK sonde retirée';
  raise notice 'SONDES : TOUS LES TESTS OK';
end $$;
