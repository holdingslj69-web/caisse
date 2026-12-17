-- Tests du refroidissement, de la remise en température et des huiles (supabase/hygiene_v3.sql), base de TEST jetable.
\set ON_ERROR_STOP 1
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
do $$
declare r uuid; r2 uuid; n int; j json;
begin
  n := (select count(*) from hyg_non_conformites);
  insert into hyg_remises (produit, duree_min, temp_atteinte) values ('Blanquette', 40, 70);
  insert into hyg_remises (produit, duree_min, temp_atteinte) values ('Soupe', 75, 65);
  if (select count(*) from hyg_non_conformites where origine = 'remise') <> 1 then raise exception 'ÉCHEC : remise en température trop lente non signalée'; end if;
  raise notice 'OK remise en température';

  insert into hyg_huiles (friteuse, type, polaires_pct) values ('Friteuse 1', 'controle', 18);
  insert into hyg_huiles (friteuse, type, polaires_pct, action) values ('Friteuse 1', 'controle', 27, 'Huile changée');
  insert into hyg_huiles (friteuse, type) values ('Friteuse 1', 'changement');
  if (select count(*) from hyg_non_conformites where origine = 'huile' and statut = 'traitee') <> 1 then raise exception 'ÉCHEC : huile dégradée'; end if;
  begin insert into hyg_huiles (friteuse, type) values ('Friteuse 1', 'controle'); raise exception 'ÉCHEC : contrôle sans valeur accepté';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK huiles de friture';

  insert into hyg_refroidissements (produit, temp_debut) values ('Bœuf bourguignon', 80) returning id into r;
  begin update hyg_refroidissements set temp_debut = 63 where id = r; raise exception 'ÉCHEC : modification directe acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  j := public.hyg_refroidissement_terminer(r, 8);
  if not (j->>'conforme')::boolean then raise exception 'ÉCHEC : refroidissement conforme'; end if;
  begin perform public.hyg_refroidissement_terminer(r, 5); raise exception 'ÉCHEC : terminé deux fois';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  insert into hyg_refroidissements (produit, temp_debut) values ('Fond de veau', 85) returning id into r2;
  j := public.hyg_refroidissement_terminer(r2, 15);
  if (j->>'conforme')::boolean or (select count(*) from hyg_non_conformites where origine = 'refroidissement') <> 1 then raise exception 'ÉCHEC : refroidissement trop lent'; end if;
  begin delete from hyg_refroidissements; raise exception 'ÉCHEC : suppression acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK refroidissement rapide';

  insert into hyg_non_conformites (constat, origine) values ('Suspicion d''intoxication : 2 clients malades après le dîner du 12', 'intoxication');
  raise notice 'OK suspicion d''intoxication enregistrée';
  raise notice 'CUISSON : TOUS LES TESTS OK';
end $$;
