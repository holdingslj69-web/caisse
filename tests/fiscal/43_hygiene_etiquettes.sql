-- Tests des étiquettes de date limite (supabase/hygiene_v4.sql), base de TEST jetable.
\set ON_ERROR_STOP 1
select set_config('test.owner', '11111111-1111-1111-1111-111111111111', false);
select set_config('test.uid', '11111111-1111-1111-1111-111111111111', false);
do $$
declare l uuid; e uuid; j date := (now() at time zone 'Europe/Paris')::date;
begin
  insert into hyg_etiquettes (produit, dlc) values ('Sauce ancienne version', now() + interval '2 days') returning id into e;
  if (select genre from hyg_etiquettes where id = e) <> 'preparation' then raise exception 'ÉCHEC : ancienne façon d''ajouter'; end if;
  insert into hyg_lots (produit, numero_lot, dlc, photos) values ('Crème 35 %', 'C12', j + 2, array['11111111-1111-1111-1111-111111111111/lots/a.jpg']) returning id into l;
  insert into hyg_etiquettes (produit, genre, conservation, dlc, lot_id) values ('Crème entamée', 'entame', '0 à +4 °C', (j + 2 + time '23:59') at time zone 'Europe/Paris', l) returning id into e;
  if (select dlc_origine from hyg_etiquettes where id = e) <> j + 2 then raise exception 'ÉCHEC : date d''origine non reprise du lot'; end if;
  begin insert into hyg_etiquettes (produit, genre, dlc, lot_id) values ('Crème entamée', 'entame', (j + 3 + time '12:00') at time zone 'Europe/Paris', l); raise exception 'ÉCHEC : date au-delà de l''emballage acceptée';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin insert into hyg_etiquettes (produit, genre, dlc, dlc_origine) values ('Cabillaud', 'decongele', now() + interval '3 days', j + 1); raise exception 'ÉCHEC : décongelé au-delà de l''origine accepté';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  insert into hyg_etiquettes (produit, genre, dlc, lot_id) values ('Quiche (crème cuite)', 'preparation', now() + interval '3 days', l);   -- cuite : nouvelle durée permise
  raise notice 'OK dates limites et date d''origine';
  insert into hyg_sorties (etiquette_id, motif) values (e, 'jete');
  begin insert into hyg_sorties (etiquette_id, motif) values (e, 'utilise'); raise exception 'ÉCHEC : sortie notée deux fois'; exception when unique_violation then null; end;
  begin update hyg_sorties set motif = 'utilise'; raise exception 'ÉCHEC : sortie modifiée'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  begin delete from hyg_etiquettes; raise exception 'ÉCHEC : étiquette supprimée'; exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; end;
  raise notice 'OK produit utilisé ou jeté, registre non modifiable';
  perform set_config('test.owner', '22222222-2222-2222-2222-222222222222', false);
  begin insert into hyg_sorties (etiquette_id, motif) values (e, 'jete'); raise exception 'ÉCHEC : étiquette d''un autre établissement';
  exception when raise_exception then if sqlerrm like 'ÉCHEC%' then raise; end if; when others then null; end;
  raise notice 'ÉTIQUETTES : TOUS LES TESTS OK';
end $$;
