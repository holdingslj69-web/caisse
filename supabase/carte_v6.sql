-- ======================================================================
-- Le Bistrot — LA CARTE v6 : préparer ses fiches, puis les envoyer sur la carte quand on le décide
-- À exécuter après carte_v5.sql, ré-exécutable. Remplace la règle « fiche → carte tout de suite » de carte_v5.
-- • Un prix changé dans une fiche reliée reste dans la fiche (prixPrepare) : la carte et la caisse ne bougent pas.
-- • « Envoyer sur la carte » écrit le prix sur la carte (et dans la caisse si la carte la suit), ou crée la ligne si elle n'y est pas.
-- • Dans l'autre sens rien ne change : un prix changé sur la carte ou à la caisse arrive tout de suite dans la fiche (prixCarte = prix réellement vendu).
-- ======================================================================
create or replace function public.carte_nombre(v jsonb) returns numeric language sql immutable as $$ select case when jsonb_typeof(v) = 'number' then round((v #>> '{}')::numeric, 2) end $$;

create or replace function public.carte_fiche_avant() returns trigger language plpgsql security definer set search_path = public as $$
declare lien boolean := false; actuel numeric; voulu numeric; lu numeric; prep numeric; avec_lu boolean; envoi boolean;
begin
  if new.col <> 'data/users/' || new.owner_id then return new; end if;
  voulu := carte_nombre(new.data->'prixCarte'); lu := carte_nombre(new.data->'prixLu'); prep := carte_nombre(new.data->'prixPrepare');
  avec_lu := new.data ? 'prixLu'; envoi := coalesce(new.data->'envoi' = 'true'::jsonb, false);
  new.data := new.data - 'prixLu' - 'envoi' - 'prixPrepare';
  select true, l.prix into lien, actuel from carte_fiches c join public.carte_lignes(new.owner_id) l on l.plat_id = c.plat_id and l.detail = c.detail
    where c.owner_id = new.owner_id and c.fiche_id = new.id limit 1;
  if lien is not true then   -- pas sur la carte : un seul prix, celui de la fiche
    if prep is not null then new.data := new.data || jsonb_build_object('prixCarte', prep); end if;
    return new;
  end if;
  -- prix touché par la personne (une fiche restée ouverte avec un ancien prix ne compte pas)
  if voulu is not null and voulu is distinct from actuel and not (avec_lu and voulu is not distinct from lu) then prep := voulu; end if;
  if envoi and prep is not null then new.data := new.data || jsonb_build_object('prixCarte', prep); return new; end if;   -- carte_fiche_apres l'écrit sur la carte
  new.data := new.data || jsonb_build_object('prixCarte', actuel);
  if prep is not null and prep is distinct from actuel then new.data := new.data || jsonb_build_object('prixPrepare', prep); end if;
  return new;
end $$;

-- Relie les fiches et les lignes de même nom. Le prix de la carte reste ; celui de la fiche, s'il est différent, devient un prix préparé.
create or replace function public.carte_fiches_etat() returns jsonb language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); neufs text[];
begin
  if o is null or not public.acces_appli('brigade') then raise exception 'Réservé aux personnes qui ont accès à Brigade.'; end if;
  with x as (
      select l.plat_id, l.detail, b.id, count(*) over (partition by l.plat_id, l.detail) as n1, count(*) over (partition by b.id) as n2
      from public.carte_lignes(o) l join brigade_docs b on b.owner_id = o and b.col = 'data/users/' || o and jsonb_typeof(b.data->'ingredients') = 'array'
        and carte_nom_simple(b.data->>'nom') in (carte_nom_simple(l.article_nom), carte_nom_simple(l.nom || ' ' || l.contenance), case when l.nb = 1 then carte_nom_simple(l.nom) end)
      where not exists (select 1 from carte_fiches c where c.plat_id = l.plat_id and c.detail = l.detail) and not exists (select 1 from carte_fiches c where c.owner_id = o and c.fiche_id = b.id)),
    i as (insert into carte_fiches (owner_id, plat_id, detail, fiche_id) select o, x.plat_id, x.detail, x.id from x where x.n1 = 1 and x.n2 = 1   -- un doute : on ne relie pas
      on conflict do nothing returning fiche_id)
    select array_agg(fiche_id) into neufs from i;
  if neufs is not null then update brigade_docs set data = data, maj_le = now() where owner_id = o and col = 'data/users/' || o and id = any (neufs); end if;
  perform carte_vers_fiches(o);
  return (select coalesce(jsonb_agg(jsonb_build_object('plat', l.plat_id, 'detail', l.detail, 'contenance', l.contenance, 'nom', l.nom, 'genre', l.genre, 'rubrique', l.rubrique, 'prix', l.prix,
      'article', l.article_nom, 'nb', l.nb, 'vin', l.vin, 'description', l.description, 'allergenes', l.allergenes, 'fiche', c.fiche_id) order by l.rubrique, l.ordre, l.detail), '[]')
    from public.carte_lignes(o) l left join carte_fiches c on c.plat_id = l.plat_id and c.detail = l.detail);
end $$;

-- Rubriques où ranger une fiche, et ce que la carte sait déjà
create or replace function public.carte_envoi_infos() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('brigade') or not public.acces_appli('carte') then raise exception 'CARTE: tu n''as pas l''accès à La Carte.'; end if;
  return jsonb_build_object('en_ligne', coalesce((select publiee from carte_reglages where owner_id = o), false),
    'viandes', coalesce((select mention_viandes <> '' from carte_reglages where owner_id = o), false),
    'rubriques', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nom', nom, 'genre', genre) order by ordre, nom), '[]') from carte_rubriques where owner_id = o));
end $$;

-- Envoie des prix préparés (fiches déjà sur la carte). Tout passe, ou rien.
create or replace function public.carte_fiches_envoyer(p_fiches text[]) returns int language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); n int;
begin
  if o is null or not public.acces_appli('brigade') or not public.acces_appli('carte') then raise exception 'CARTE: tu n''as pas l''accès à La Carte pour changer ce prix.'; end if;
  update brigade_docs b set data = b.data || '{"envoi": true}', maj_le = now() where b.owner_id = o and b.col = 'data/users/' || o and b.id = any (p_fiches) and b.data ? 'prixPrepare'
    and exists (select 1 from carte_fiches c where c.owner_id = o and c.fiche_id = b.id);
  get diagnostics n = row_count; return n;
end $$;

-- Met une fiche sur la carte : nouvelle ligne dans une rubrique, ou contenance de plus d'une boisson déjà là (p_plat)
create or replace function public.carte_fiche_ajouter(p_fiche text, p_rubrique uuid, p_plat uuid, p_infos jsonb) returns void language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); f jsonb; r carte_rubriques; pl carte_plats; px numeric; d text := left(trim(coalesce(p_infos->>'detail', '')), 40); nom_ text := left(trim(coalesce(p_infos->>'nom', '')), 60);
  al text[]; v jsonb := '{}'; cat text := coalesce(p_infos->>'vin_categorie', ''); app text := left(trim(coalesce(p_infos->>'vin_appellation', '')), 80);
begin
  if o is null or not public.acces_appli('brigade') or not public.acces_appli('carte') then raise exception 'CARTE: tu n''as pas l''accès à La Carte.'; end if;
  select data into f from brigade_docs where owner_id = o and col = 'data/users/' || o and id = p_fiche for update;
  if f is null then raise exception 'CARTE: enregistre d''abord la fiche.'; end if;
  px := coalesce(carte_nombre(f->'prixPrepare'), carte_nombre(f->'prixCarte'));
  if px is null or px <= 0 then raise exception 'CARTE: écris d''abord ton prix de vente.'; end if;
  if exists (select 1 from carte_fiches c join public.carte_lignes(o) l on l.plat_id = c.plat_id and l.detail = c.detail where c.owner_id = o and c.fiche_id = p_fiche) then raise exception 'CARTE: cette fiche est déjà sur la carte.'; end if;
  if p_plat is not null then
    select * into pl from carte_plats where id = p_plat and owner_id = o for update;
    if pl.id is null then raise exception 'CARTE: cette boisson n''est plus sur la carte.'; end if;
    if d = '' then raise exception 'CARTE: indique la contenance.'; end if;
    if pl.detail = d or exists (select 1 from jsonb_array_elements(pl.formats) x where x->>'detail' = d) then raise exception 'CARTE: cette contenance est déjà sur la carte.'; end if;
    if jsonb_array_length(pl.formats) >= 6 then raise exception 'CARTE: déjà 7 contenances pour cette boisson.'; end if;
    update carte_plats set formats = formats || jsonb_build_array(jsonb_build_object('detail', d, 'prix', trim_scale(px))) where id = pl.id;
  else
    select * into r from carte_rubriques where id = p_rubrique and owner_id = o;
    if r.id is null then raise exception 'CARTE: choisis une rubrique.'; end if;
    if nom_ = '' then raise exception 'CARTE: donne un nom.'; end if;
    if r.genre <> 'cuisine' and d = '' then raise exception 'CARTE: indique la contenance.'; end if;
    if r.genre = 'vins' then
      if cat not in ('aop', 'igp', 'vdf', 'ue', 'autre') or (cat in ('aop', 'igp', 'autre') and app = '') then raise exception 'CARTE: la loi impose la catégorie et l''appellation du vin.'; end if;
      v := jsonb_build_object('categorie', cat) || case when cat in ('vdf', 'ue') then '{}'::jsonb else jsonb_build_object('appellation', app) end;
    end if;
    select coalesce(array_agg(distinct x), '{}') into al from (select case a when 'fruits_coque' then 'fruits_a_coque' else a end as x from jsonb_array_elements_text(case when jsonb_typeof(f->'allergenes') = 'array' then f->'allergenes' else '[]' end) a) z
      where x in ('gluten','crustaces','oeufs','poissons','arachides','soja','lait','fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques');
    insert into carte_plats (owner_id, rubrique_id, nom, description, prix, detail, allergenes, allergenes_verifies, origine, vin, ordre)
      values (o, r.id, nom_, left(coalesce(f->>'accroche', ''), 200), px, d, al, coalesce((p_infos->>'sans_allergene')::boolean, false) and al = '{}', left(trim(coalesce(p_infos->>'origine', '')), 80), v,
        (select coalesce(max(ordre), 0) + 1 from carte_plats where rubrique_id = r.id)) returning * into pl;
  end if;
  delete from carte_fiches where owner_id = o and fiche_id = p_fiche;   -- ancien lien vers une contenance disparue
  insert into carte_fiches (owner_id, plat_id, detail, fiche_id) values (o, pl.id, case when p_plat is null then '' else d end, p_fiche) on conflict (plat_id, detail) do update set fiche_id = excluded.fiche_id;
  update brigade_docs set data = (data - 'prixPrepare') || jsonb_build_object('prixCarte', px), maj_le = now() where owner_id = o and col = 'data/users/' || o and id = p_fiche;
end $$;

revoke all on function public.carte_nombre(jsonb), public.carte_fiche_avant(), public.carte_fiches_etat(), public.carte_envoi_infos(), public.carte_fiches_envoyer(text[]), public.carte_fiche_ajouter(text, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.carte_fiches_etat(), public.carte_envoi_infos(), public.carte_fiches_envoyer(text[]), public.carte_fiche_ajouter(text, uuid, uuid, jsonb) to authenticated;

select 'La Carte v6 installée : fiches préparées, puis envoyées sur la carte' as resultat;
