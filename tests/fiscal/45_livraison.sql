-- Tests de la livraison unique (supabase/hygiene_v6.sql), base de TEST jetable.
\set ON_ERROR_STOP 1
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false), set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
do $$
declare o text := '11111111-1111-1111-1111-111111111111'; v uuid; w uuid; r json; j date := public.hyg_jour(); n int := (select count(*) from hyg_non_conformites); b jsonb;
begin
  begin insert into hyg_livraisons (photos) values ('{}'); raise exception 'ÉCHEC : livraison sans photo'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin insert into hyg_livraisons (photos) values (array['22222222-2222-2222-2222-222222222222/lots/a.jpg']); raise exception 'ÉCHEC : photo d''un autre'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  insert into hyg_livraisons (fournisseur, bon, photos, temperatures) values ('Pomona', array[o || '/lots/bon.jpg'], array[o || '/lots/1.jpg', o || '/lots/2.jpg', o || '/lots/3.jpg'], '{"poisson": 5, "viande": 3.5}') returning id into v;
  if (select count(*) from hyg_non_conformites) <> n + 1 then raise exception 'ÉCHEC : trop chaud non signalé tout de suite'; end if;
  raise notice 'OK livraison gardée, trop chaud signalé tout de suite';
  begin perform hyg_livraison_valider(v, jsonb_build_object('produits', jsonb_build_array(jsonb_build_object('produit', 'X', 'photo', o || '/lots/autre.jpg')))); raise exception 'ÉCHEC : photo inconnue'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  r := hyg_livraison_valider(v, jsonb_build_object('fournisseur', 'Pomona', 'numero', 'BL 77', 'date', j, 'produits', jsonb_build_array(
    jsonb_build_object('produit', 'Cabillaud', 'lot', 'C1', 'dlc', j + 2, 'famille', 'poisson', 'photo', o || '/lots/1.jpg'),
    jsonb_build_object('produit', 'Crème', 'lot', 'K9', 'dlc', j + 9, 'famille', 'cremerie', 'photo', o || '/lots/2.jpg'),
    jsonb_build_object('produit', 'Yaourt', 'dlc', j - 1, 'famille', 'cremerie', 'photo', o || '/lots/2.jpg')),
    'lignes', '[{"p":"Cabillaud","u":"kg","qb":4.2,"prix":18},{"p":"Crème","u":"L","qb":6,"prix":null},{"p":"","u":"kg","qb":1},{"p":"Sac","u":"carton","qb":1}]'::jsonb));
  if (r->>'produits')::int <> 3 or (r->>'lignes')::int <> 2 or (r->>'ecarts')::int <> 2 then raise exception 'ÉCHEC : compte rendu %', r; end if;
  if (select count(*) from hyg_lots where livraison_id = v) <> 4 then raise exception 'ÉCHEC : la photo sans produit doit rester retrouvable'; end if;
  if (select temperature from hyg_lots where livraison_id = v and produit = 'Crème') <> 3.5 then raise exception 'ÉCHEC : température de la famille'; end if;
  if (select count(*) from hyg_non_conformites) <> n + 2 or (select constat from hyg_non_conformites order by cree_le desc, constat like '%Yaourt%' desc limit 1) not like '%Yaourt%' then raise exception 'ÉCHEC : une seule non-conformité de plus attendue'; end if;
  select data into b from brigade_docs where owner_id = o::uuid and col = 'data/users/' || o || '/compta/bls' and id = 'liv' || replace(v::text, '-', '');
  if b is null or jsonb_array_length(b->'lignes') <> 2 or b->>'num' <> 'BL 77' or not exists (select 1 from brigade_docs where owner_id = o::uuid and col = 'fournisseurs' and id = b->>'f') then raise exception 'ÉCHEC : bon absent de Brigade %', b; end if;
  if (hyg_livraison_valider(v, '{}')->>'deja') is null then raise exception 'ÉCHEC : validée deux fois'; end if;
  raise notice 'OK produits au registre, bon dans Brigade, une seule fois';
  insert into hyg_livraisons (photos) values (array[o || '/lots/9.jpg']) returning id into w;
  r := hyg_livraison_valider(w, jsonb_build_object('produits', jsonb_build_array(jsonb_build_object('produit', '', 'photo', o || '/lots/9.jpg'))));
  if (r->>'brigade')::boolean or not exists (select 1 from hyg_lots where livraison_id = w and produit = 'Produit (voir la photo)') then raise exception 'ÉCHEC : livraison sans bon'; end if;
  perform set_config('test.owner', '22222222-2222-2222-2222-222222222222', false);
  begin perform hyg_livraison_valider(w, '{}'); raise exception 'ÉCHEC : livraison d''un autre établissement'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'LIVRAISON : TOUS LES TESTS OK';
end $$;
