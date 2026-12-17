-- Tests du prénom du gérant (supabase/prenoms_v1.sql), base de TEST jetable.
\set ON_ERROR_STOP 1
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
do $$
begin
  if public.nom_affiche_moi() <> 'Gérant' then raise exception 'ÉCHEC : sans prénom, « Gérant »'; end if;
  perform public.prenom_definir('Yannis');
  if public.prenom_moi() <> 'Yannis' or public.hyg_nom_moi() <> 'Yannis' then raise exception 'ÉCHEC : prénom enregistré'; end if;
  begin perform public.prenom_definir('<script>'); raise exception 'ÉCHEC : prénom dangereux accepté';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  perform public.prenom_definir('Jean-Éric');
  if public.prenom_moi() <> 'Jean-Éric' then raise exception 'ÉCHEC : prénom composé accentué'; end if;
  perform public.prenom_definir('Yannis');
  insert into hyg_releves (equipement_id, valeur) select id, 3 from hyg_equipements where nom = 'Frigo du passe' limit 1;
  if (select par_nom from hyg_releves order by cree_le desc, id desc limit 1) <> 'Yannis' then raise exception 'ÉCHEC : prénom au registre'; end if;
  raise notice 'OK prénom du gérant (accueil et registre d''hygiène)';
end $$;
