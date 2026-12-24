-- ======================================================================
-- Le Bistrot — LA CARTE v5 : prix reliés entre la carte, la caisse et les fiches techniques de Brigade
-- À exécuter après carte_v4.sql et brigade_v1.sql, ré-exécutable
-- • Une fiche technique reliée à une ligne de la carte (plat, ou une contenance d'une boisson) a toujours le même prix de vente :
--   changer l'un change l'autre. Si l'article suit la caisse, le prix de la caisse change aussi (sa trace habituelle reste écrite).
-- • Au moment du lien, c'est le prix de la carte qui gagne.
-- • Changer un prix depuis une fiche demande l'accès à La Carte, et à l'Espace gérant si l'article vient de la caisse.
-- Marche sans la caisse. Les tickets déjà faits ne changent jamais.
-- ======================================================================
create table if not exists public.carte_fiches (
  owner_id uuid not null references auth.users(id) on delete cascade,
  plat_id uuid not null references public.carte_plats(id) on delete cascade,
  detail text not null default '' check (char_length(detail) <= 40),     -- '' = première contenance, sinon celle de carte_plats.formats
  fiche_id text not null check (char_length(fiche_id) <= 100),           -- brigade_docs ; une fiche supprimée n'est pas recréée
  cree_le timestamptz not null default now(),
  primary key (plat_id, detail)
);
create index if not exists carte_fiches_fiche on public.carte_fiches (owner_id, fiche_id);
alter table public.carte_fiches enable row level security;
revoke all on public.carte_fiches from anon, authenticated;              -- seulement par les fonctions ci-dessous

create or replace function public.carte_nom_simple(t text) returns text language sql immutable as $$
  select trim(regexp_replace(translate(replace(lower(coalesce(t, '')), 'œ', 'oe'), 'àâäéèêëîïôöùûüç''’', 'aaaeeeeiioouuuc  '), '[^a-z0-9]+', ' ', 'g')) $$;

-- Toutes les lignes vendables de la carte, avec leur prix réel (celui de la caisse quand la carte la suit) — interne
create or replace function public.carte_lignes(p_owner uuid) returns table (plat_id uuid, detail text, contenance text, nom text, genre text, rubrique text, prix numeric, article_id uuid,
  article_nom text, article_suivi boolean, nb int, vin jsonb, description text, allergenes text[], ordre int)
language sql stable security definer set search_path = public as $$
  with s as (select coalesce((select suivre_caisse from carte_reglages where owner_id = p_owner), true) as suivre),
  l as (
    select p.id, '' as detail, p.detail as contenance, p.prix, p.caisse_article_id as art, p.nom, p.rubrique_id, p.vin, p.description, p.allergenes, p.ordre, 1 + jsonb_array_length(p.formats) as nb from carte_plats p where p.owner_id = p_owner
    union all
    select distinct on (p.id, f->>'detail') p.id, f->>'detail', f->>'detail', (f->>'prix')::numeric, case when f->>'caisse_article_id' ~ '^[0-9a-f-]{36}$' then (f->>'caisse_article_id')::uuid end, p.nom, p.rubrique_id, p.vin, p.description, p.allergenes, p.ordre, 1 + jsonb_array_length(p.formats)
      from carte_plats p cross join lateral jsonb_array_elements(p.formats) f where p.owner_id = p_owner and coalesce(f->>'detail', '') <> ''
  )
  select l.id, l.detail, l.contenance, l.nom, r.genre, r.nom, case when s.suivre and a.id is not null then a.prix else l.prix end, a.id, a.nom, s.suivre and a.id is not null, l.nb, l.vin, l.description, l.allergenes, l.ordre
  from l join carte_rubriques r on r.id = l.rubrique_id cross join s left join public.carte_articles_caisse(p_owner) a on a.id = l.art;
$$;

-- La carte ou la caisse a changé : les fiches reliées prennent le prix (interne)
create or replace function public.carte_vers_fiches(p_owner uuid, p_plats uuid[] default null) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from carte_fiches where owner_id = p_owner) then return 0; end if;
  update brigade_docs b set data = b.data || jsonb_build_object('prixCarte', x.prix), maj_le = now()
    from (select c.fiche_id, l.prix from carte_fiches c join public.carte_lignes(p_owner) l on l.plat_id = c.plat_id and l.detail = c.detail
          where c.owner_id = p_owner and l.prix is not null and (p_plats is null or c.plat_id = any (p_plats))) x
    where b.owner_id = p_owner and b.col = 'data/users/' || p_owner and b.id = x.fiche_id and (b.data->'prixCarte') is distinct from to_jsonb(x.prix)
      and (case when jsonb_typeof(b.data->'prixCarte') = 'number' then (b.data->>'prixCarte')::numeric end) is distinct from x.prix;
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.carte_plats_vers_fiches() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- une contenance renommée garde sa fiche quand il n'y en a qu'une de changée
  if jsonb_array_length(new.formats) = jsonb_array_length(old.formats) then
    update carte_fiches c set detail = x.nv from (
      select a.f->>'detail' as av, b.f->>'detail' as nv, count(*) over () as n from jsonb_array_elements(old.formats) with ordinality a(f, i) join jsonb_array_elements(new.formats) with ordinality b(f, i) using (i)
      where a.f->>'detail' is distinct from b.f->>'detail') x
      where x.n = 1 and c.plat_id = new.id and c.detail = x.av and coalesce(x.nv, '') <> '' and not exists (select 1 from carte_fiches d where d.plat_id = new.id and d.detail = x.nv);
  end if;
  perform carte_vers_fiches(new.owner_id, array[new.id]);
  return null;
end $$;
drop trigger if exists carte_plats_vers_fiches on public.carte_plats;
create trigger carte_plats_vers_fiches after update of prix, formats, caisse_article_id on public.carte_plats for each row execute function public.carte_plats_vers_fiches();

create or replace function public.carte_tout_vers_fiches() returns trigger language plpgsql security definer set search_path = public as $$
begin perform carte_vers_fiches(new.owner_id); return null; end $$;
drop trigger if exists carte_reglages_vers_fiches on public.carte_reglages;
create trigger carte_reglages_vers_fiches after update of suivre_caisse on public.carte_reglages for each row when (new.suivre_caisse is distinct from old.suivre_caisse) execute function public.carte_tout_vers_fiches();
do $$ begin
  if to_regclass('public.caisse_articles') is not null then
    execute 'drop trigger if exists caisse_articles_vers_fiches on public.caisse_articles';
    execute 'create trigger caisse_articles_vers_fiches after update of prix on public.caisse_articles for each row when (new.prix is distinct from old.prix) execute function public.carte_tout_vers_fiches()';
  end if;
end $$;

-- Écrit un prix sur la carte, ou dans la caisse si la carte la suit (interne)
create or replace function public.carte_prix_ecrire(p_owner uuid, p_plat uuid, p_detail text, p_prix numeric) returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from public.carte_lignes(p_owner) x where x.plat_id = p_plat and x.detail = p_detail;
  if l.plat_id is null or l.prix is not distinct from p_prix then return; end if;
  if p_prix is null or p_prix < 0 or p_prix >= 100000 then raise exception 'CARTE: prix incorrect.'; end if;
  if not public.acces_appli('carte') then raise exception 'CARTE: tu n''as pas l''accès à La Carte pour changer ce prix.'; end if;
  if l.article_suivi then
    if not public.acces_appli('gestion') then raise exception 'CARTE: ce prix vient de la caisse, il faut l''accès à l''Espace gérant pour le changer.'; end if;
    execute 'update public.caisse_articles set prix = $1 where id = $2 and owner_id = $3' using p_prix, l.article_id, p_owner;
  elsif p_detail = '' then update carte_plats set prix = p_prix where id = p_plat and owner_id = p_owner;
  else
    update carte_plats set formats = (select jsonb_agg(case when f->>'detail' = p_detail then f || jsonb_build_object('prix', trim_scale(p_prix)) else f end order by i) from jsonb_array_elements(formats) with ordinality e(f, i))
      where id = p_plat and owner_id = p_owner;
  end if;
end $$;

-- Une fiche a changé. « prixLu » = prix affiché à l'ouverture de la fiche : si la personne n'y a pas touché, on garde celui de la carte,
-- pour qu'une fiche restée ouverte ne remette jamais un ancien prix sur la carte.
create or replace function public.carte_fiche_avant() returns trigger language plpgsql security definer set search_path = public as $$
declare actuel numeric; voulu numeric; lu numeric;
begin
  if new.col <> 'data/users/' || new.owner_id then return new; end if;
  voulu := case when jsonb_typeof(new.data->'prixCarte') = 'number' then round((new.data->>'prixCarte')::numeric, 2) end;
  lu := case when jsonb_typeof(new.data->'prixLu') = 'number' then round((new.data->>'prixLu')::numeric, 2) end;
  if new.data ? 'prixLu' then
    if voulu is not distinct from lu then voulu := null; end if;
    new.data := new.data - 'prixLu';
  end if;
  if voulu is null then
    select l.prix into actuel from carte_fiches c join public.carte_lignes(new.owner_id) l on l.plat_id = c.plat_id and l.detail = c.detail where c.owner_id = new.owner_id and c.fiche_id = new.id limit 1;
    if actuel is not null then new.data := new.data || jsonb_build_object('prixCarte', actuel); end if;
  end if;
  return new;
end $$;
drop trigger if exists carte_fiche_avant on public.brigade_docs;
create trigger carte_fiche_avant before insert or update of data on public.brigade_docs for each row execute function public.carte_fiche_avant();

create or replace function public.carte_fiche_apres() returns trigger language plpgsql security definer set search_path = public as $$
declare c record; p numeric;
begin
  if new.col <> 'data/users/' || new.owner_id or jsonb_typeof(new.data->'prixCarte') is distinct from 'number' then return null; end if;
  p := round((new.data->>'prixCarte')::numeric, 2);
  for c in select plat_id, detail from carte_fiches where owner_id = new.owner_id and fiche_id = new.id loop
    perform carte_prix_ecrire(new.owner_id, c.plat_id, c.detail, p); end loop;
  return null;
end $$;
drop trigger if exists carte_fiche_apres on public.brigade_docs;
create trigger carte_fiche_apres after update of data on public.brigade_docs for each row when (new.data->'prixCarte' is distinct from old.data->'prixCarte') execute function public.carte_fiche_apres();

-- ------------------------------------------------------------------ Pour Brigade
-- Relie tout seul les fiches et les lignes de même nom, puis renvoie la carte (fiche_id vide = pas encore de fiche)
create or replace function public.carte_fiches_etat() returns jsonb language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('brigade') then raise exception 'Réservé aux personnes qui ont accès à Brigade.'; end if;
  insert into carte_fiches (owner_id, plat_id, detail, fiche_id)
    select o, x.plat_id, x.detail, x.id from (
      select l.plat_id, l.detail, b.id, count(*) over (partition by l.plat_id, l.detail) as n1, count(*) over (partition by b.id) as n2
      from public.carte_lignes(o) l join brigade_docs b on b.owner_id = o and b.col = 'data/users/' || o and jsonb_typeof(b.data->'ingredients') = 'array'
        and carte_nom_simple(b.data->>'nom') in (carte_nom_simple(l.article_nom), carte_nom_simple(l.nom || ' ' || l.contenance), case when l.nb = 1 then carte_nom_simple(l.nom) end)
      where not exists (select 1 from carte_fiches c where c.plat_id = l.plat_id and c.detail = l.detail) and not exists (select 1 from carte_fiches c where c.owner_id = o and c.fiche_id = b.id)) x
    where x.n1 = 1 and x.n2 = 1   -- un doute : on ne relie pas
    on conflict do nothing;
  perform carte_vers_fiches(o);
  return (select coalesce(jsonb_agg(jsonb_build_object('plat', l.plat_id, 'detail', l.detail, 'contenance', l.contenance, 'nom', l.nom, 'genre', l.genre, 'rubrique', l.rubrique, 'prix', l.prix,
      'article', l.article_nom, 'nb', l.nb, 'vin', l.vin, 'description', l.description, 'allergenes', l.allergenes, 'fiche', c.fiche_id) order by l.rubrique, l.ordre, l.detail), '[]')
    from public.carte_lignes(o) l left join carte_fiches c on c.plat_id = l.plat_id and c.detail = l.detail);
end $$;

-- Crée la fiche et son lien ensemble ; rien si la ligne a déjà eu une fiche (deux appareils ouverts en même temps, ou fiche supprimée exprès)
create or replace function public.carte_fiche_creer(p_plat uuid, p_detail text, p_fiche jsonb) returns boolean language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); i text := p_fiche->>'id'; px numeric; n int;
begin
  if o is null or not public.acces_appli('brigade') then raise exception 'Réservé aux personnes qui ont accès à Brigade.'; end if;
  if coalesce(i, '') !~ '^[a-z0-9]{6,40}$' or jsonb_typeof(p_fiche->'ingredients') is distinct from 'array' or length(p_fiche::text) > 20000 then raise exception 'Fiche incorrecte.'; end if;
  select l.prix into px from public.carte_lignes(o) l where l.plat_id = p_plat and l.detail = p_detail;
  if not found then raise exception 'Cette ligne n''est plus sur la carte.'; end if;
  insert into carte_fiches (owner_id, plat_id, detail, fiche_id) values (o, p_plat, p_detail, i) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  insert into brigade_docs (owner_id, col, id, data) values (o, 'data/users/' || o, i, (p_fiche - 'prixLu') || jsonb_build_object('prixCarte', px));
  return true;
end $$;

-- ------------------------------------------------------------------ Pour La Carte : changer un prix qui vient de la caisse
create or replace function public.carte_prix_changer(p_plat uuid, p_detail text, p_prix numeric) returns void language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('carte') then raise exception 'La Carte est réservée au gérant et aux responsables.'; end if;
  if p_prix is null then raise exception 'Indique un prix.'; end if;
  perform carte_prix_ecrire(o, p_plat, p_detail, round(p_prix, 2));
end $$;

revoke all on function public.carte_lignes(uuid), public.carte_vers_fiches(uuid, uuid[]), public.carte_plats_vers_fiches(), public.carte_tout_vers_fiches(), public.carte_prix_ecrire(uuid, uuid, text, numeric),
  public.carte_fiche_avant(), public.carte_fiche_apres(), public.carte_fiches_etat(), public.carte_fiche_creer(uuid, text, jsonb), public.carte_prix_changer(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.carte_fiches_etat(), public.carte_fiche_creer(uuid, text, jsonb), public.carte_prix_changer(uuid, text, numeric) to authenticated;

select 'La Carte v5 installée : prix reliés aux fiches de Brigade' as resultat;
