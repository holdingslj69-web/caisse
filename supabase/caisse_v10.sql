-- =====================================================================
-- Caisse du Bistrot — v10 (à exécuter APRÈS caisse_v9.sql, ré-exécutable)
-- • Carte modifiable directement sur la caisse (droit « carte ») : ajouter, modifier, retirer, ranger les produits
-- • Stock : produits de stock (bouteille, fût, kg, pièce…), en continu ou « par service » (remis à niveau à chaque service)
--   – chaque article de la carte peut consommer une fraction d'un produit de stock (1 verre = 1/6 de bouteille)
--   – décompte automatique à la commande, remis en stock si l'article est annulé
--   – entrées (livraisons), inventaires, pertes à la main ; référence externe pour le lien avec l'appli des factures (Brigade)
-- Les données fiscales ne sont pas concernées.
-- =====================================================================

-- ------------------------------------------------------------------ Produits de stock
create table if not exists public.caisse_stock (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 40),
  unite text not null default 'pièce' check (char_length(unite) between 1 and 15),
  mode text not null default 'general' check (mode in ('general', 'service')),
  quantite numeric(14,4) not null default 0,
  par_service numeric(14,4) not null default 0,       -- mode service : quantité remise à chaque nouveau service
  alerte numeric(14,4) not null default 0,             -- seuil « bientôt épuisé »
  bloquer boolean not null default false,              -- empêcher la vente quand il n'en reste plus
  ref_externe text check (char_length(ref_externe) <= 60),   -- lien avec l'appli des factures (Brigade)
  actif boolean not null default true,
  maj_le timestamptz not null default now()
);
create index if not exists caisse_stock_owner on public.caisse_stock (owner_id);

create table if not exists public.caisse_stock_mouvements (
  id bigserial primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  stock_id uuid not null references public.caisse_stock(id) on delete cascade,
  delta numeric(14,4) not null,
  apres numeric(14,4) not null,
  type text not null check (type in ('vente', 'annulation', 'entree', 'inventaire', 'perte', 'service', 'facture')),
  libelle text not null default '',
  employe_nom text not null default '',
  cree_le timestamptz not null default now()
);
create index if not exists caisse_stock_mvt on public.caisse_stock_mouvements (owner_id, stock_id, cree_le desc);

alter table public.caisse_stock enable row level security;
alter table public.caisse_stock_mouvements enable row level security;
revoke all on public.caisse_stock, public.caisse_stock_mouvements from anon;
grant select, insert, update on public.caisse_stock to authenticated;
grant select on public.caisse_stock_mouvements to authenticated;
drop policy if exists caisse_stock_gerant on public.caisse_stock;
create policy caisse_stock_gerant on public.caisse_stock for all to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer()) with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists caisse_stock_mvt_lecture on public.caisse_stock_mouvements;
create policy caisse_stock_mvt_lecture on public.caisse_stock_mouvements for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Article → produit de stock : consommation = stock_qte / stock_parts (ex. 1/6 de bouteille pour un verre)
alter table public.caisse_articles add column if not exists stock_id uuid references public.caisse_stock(id) on delete set null;
alter table public.caisse_articles add column if not exists stock_qte numeric(10,4) not null default 1;
alter table public.caisse_articles add column if not exists stock_parts int not null default 1;
do $$ begin
  alter table public.caisse_articles add constraint caisse_articles_stock_check check (stock_qte > 0 and stock_parts between 1 and 1000);
exception when duplicate_object then null; end $$;

-- Mouvement de stock (interne)
create or replace function public.caisse_stock_bouger(p_stock uuid, p_delta numeric, p_type text, p_libelle text, p_employe text) returns numeric
language plpgsql security definer set search_path = public as $$
declare s caisse_stock;
begin
  update caisse_stock set quantite = quantite + p_delta, maj_le = now() where id = p_stock returning * into s;
  if s.id is null then return null; end if;
  insert into caisse_stock_mouvements (owner_id, stock_id, delta, apres, type, libelle, employe_nom)
    values (s.owner_id, s.id, p_delta, s.quantite, p_type, left(coalesce(p_libelle, ''), 80), coalesce(p_employe, ''));
  return s.quantite;
end $$;

-- Décompte automatique : tout changement d'une ligne de note (ajout, annulation, quantité, partage) bouge le stock
create or replace function public.caisse_lignes_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare a caisse_articles; s caisse_stock; avant numeric := 0; apres numeric := 0; poids numeric; delta numeric; m text[];
begin
  if coalesce(new.article_id, old.article_id) is null then return coalesce(new, old); end if;
  select * into a from caisse_articles where id = coalesce(new.article_id, old.article_id);
  if a.stock_id is null then return coalesce(new, old); end if;
  -- quantité consommée avant / après (une part d'article partagé « (1/n) » ne compte que pour 1/n)
  if tg_op <> 'INSERT' and old.statut in ('active', 'payee') then
    m := regexp_match(old.libelle, '\(1/([0-9]+)\)$');
    avant := old.quantite / coalesce(m[1]::numeric, 1);
  end if;
  if tg_op <> 'DELETE' and new.statut in ('active', 'payee') then
    m := regexp_match(new.libelle, '\(1/([0-9]+)\)$');
    apres := new.quantite / coalesce(m[1]::numeric, 1);
  end if;
  if avant = apres then return coalesce(new, old); end if;
  poids := a.stock_qte / greatest(1, a.stock_parts);
  delta := -(apres - avant) * poids;
  select * into s from caisse_stock where id = a.stock_id;
  if delta < 0 and s.bloquer and s.quantite + delta < -0.0001 then
    raise exception '« % » est épuisé (reste % %).', a.nom, trim(to_char(greatest(s.quantite, 0), 'FM999990.##')), s.unite;
  end if;
  perform caisse_stock_bouger(a.stock_id, delta, case when delta < 0 then 'vente' else 'annulation' end,
    a.nom || ' × ' || trim(to_char(abs(apres - avant), 'FM999990.###')), '');
  return coalesce(new, old);
end $$;
drop trigger if exists caisse_lignes_stock on public.caisse_lignes;
create trigger caisse_lignes_stock after insert or update of quantite, statut, libelle or delete on public.caisse_lignes
  for each row execute function public.caisse_lignes_stock();

-- ------------------------------------------------------------------ Traçabilité : on note qui a changé un prix (caisse ou espace gérant)
create or replace function public.caisse_trace_article() returns trigger
language plpgsql security definer set search_path = public as $$
declare qui text := coalesce(nullif(current_setting('caisse.auteur', true), ''), '');
  ou text := coalesce(nullif(current_setting('caisse.appareil', true), ''), 'Espace gérant');
begin
  if tg_op = 'UPDATE' and (new.prix is distinct from old.prix or new.tva is distinct from old.tva) then
    perform caisse_journaliser(new.owner_id, 'modif_article', format('%s : %s € (TVA %s %%) → %s € (TVA %s %%)', new.nom, old.prix, old.tva, new.prix, new.tva),
      qui, ou, jsonb_build_object('article', new.id));
  elsif tg_op = 'UPDATE' and new.actif is distinct from old.actif then
    perform caisse_journaliser(new.owner_id, 'modif_article', format('%s : %s', new.nom, case when new.actif then 'remis en vente' else 'retiré de la vente' end),
      qui, ou, jsonb_build_object('article', new.id));
  elsif tg_op = 'INSERT' then
    perform caisse_journaliser(new.owner_id, 'creation_article', format('Nouvel article : %s à %s € (TVA %s %%)', new.nom, new.prix, new.tva),
      qui, ou, jsonb_build_object('article', new.id));
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------ Carte depuis la caisse
create or replace function public.caisse_carte_verifier(p_owner uuid, p_employee uuid, p_nom text, p_appareil text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not caisse_a_droit(p_owner, p_employee, 'carte') then raise exception 'Ton profil ne permet pas de modifier la carte.'; end if;
  perform set_config('caisse.auteur', coalesce(p_nom, ''), true);
  perform set_config('caisse.appareil', coalesce(p_appareil, ''), true);
end $$;

-- Carte complète pour l'éditeur (y compris les articles retirés de la vente) + stocks
create or replace function public.caisse_carte(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return json_build_object(
    'peut_modifier', caisse_a_droit(x.owner, x.employee_id, 'carte'),
    'categories', (select coalesce(json_agg(json_build_object('id', c.id, 'nom', c.nom, 'couleur', c.couleur, 'suite', c.suite, 'logo', c.logo, 'actif', c.actif)
        order by c.ordre, c.nom), '[]'::json) from caisse_categories c where c.owner_id = x.owner),
    'articles', (select coalesce(json_agg(json_build_object('id', a.id, 'categorie', a.categorie_id, 'nom', a.nom, 'prix', a.prix, 'tva', a.tva,
        'destination', a.destination, 'couleur', a.couleur, 'actif', a.actif, 'ordre', a.ordre, 'options', a.options,
        'stock_id', a.stock_id, 'stock_qte', a.stock_qte, 'stock_parts', a.stock_parts) order by a.ordre, a.nom), '[]'::json)
      from caisse_articles a where a.owner_id = x.owner),
    'stock', caisse_stock_json(x.owner));
end $$;

create or replace function public.caisse_stock_json(p_owner uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', s.id, 'nom', s.nom, 'unite', s.unite, 'mode', s.mode, 'quantite', s.quantite,
      'par_service', s.par_service, 'alerte', s.alerte, 'bloquer', s.bloquer, 'ref_externe', s.ref_externe, 'actif', s.actif,
      'articles', (select coalesce(json_agg(a.nom order by a.nom), '[]'::json) from caisse_articles a where a.stock_id = s.id and a.actif))
    order by s.nom), '[]'::json)
  from caisse_stock s where s.owner_id = p_owner and s.actif;
$$;

-- Créer ou modifier un article (p_article.id vide = création)
create or replace function public.caisse_carte_article(p_token text, p_op text, p_article jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; a caisse_articles; cat uuid; id_ uuid := nullif(p_article->>'id', '')::uuid; st uuid := nullif(p_article->>'stock_id', '')::uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_carte_verifier(x.owner, x.employee_id, x.employe_nom, x.appareil_nom);
  cat := nullif(p_article->>'categorie', '')::uuid;
  if cat is not null and not exists (select 1 from caisse_categories where id = cat and owner_id = x.owner) then raise exception 'Catégorie introuvable.'; end if;
  if st is not null and not exists (select 1 from caisse_stock where id = st and owner_id = x.owner) then raise exception 'Produit de stock introuvable.'; end if;
  if coalesce(trim(p_article->>'nom'), '') = '' then raise exception 'Donne un nom au produit.'; end if;
  if (p_article->>'prix')::numeric is null or (p_article->>'prix')::numeric < 0 then raise exception 'Prix incorrect.'; end if;
  if id_ is null then
    insert into caisse_articles (owner_id, categorie_id, nom, prix, tva, destination, couleur, ordre, stock_id, stock_qte, stock_parts)
    values (x.owner, cat, left(trim(p_article->>'nom'), 40), round((p_article->>'prix')::numeric, 2), coalesce((p_article->>'tva')::numeric, 10),
      coalesce(nullif(p_article->>'destination', ''), 'cuisine'), nullif(p_article->>'couleur', ''),
      coalesce((select max(ordre) + 1 from caisse_articles where owner_id = x.owner and categorie_id is not distinct from cat), 0),
      st, coalesce((p_article->>'stock_qte')::numeric, 1), coalesce((p_article->>'stock_parts')::int, 1))
    returning * into a;
  else
    update caisse_articles set categorie_id = cat, nom = left(trim(p_article->>'nom'), 40), prix = round((p_article->>'prix')::numeric, 2),
      tva = coalesce((p_article->>'tva')::numeric, tva), destination = coalesce(nullif(p_article->>'destination', ''), destination),
      couleur = nullif(p_article->>'couleur', ''), actif = coalesce((p_article->>'actif')::boolean, actif),
      stock_id = st, stock_qte = coalesce((p_article->>'stock_qte')::numeric, 1), stock_parts = coalesce((p_article->>'stock_parts')::int, 1)
    where id = id_ and owner_id = x.owner returning * into a;
    if a.id is null then raise exception 'Produit introuvable.'; end if;
  end if;
  return caisse_carte(p_token, p_op);
end $$;

-- Ordre des produits dans une catégorie (glisser-déposer)
create or replace function public.caisse_carte_ordre(p_token text, p_op text, p_ids uuid[]) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; i int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_carte_verifier(x.owner, x.employee_id, x.employe_nom, x.appareil_nom);
  for i in 1..coalesce(array_length(p_ids, 1), 0) loop
    update caisse_articles set ordre = i where id = p_ids[i] and owner_id = x.owner;
  end loop;
  return caisse_carte(p_token, p_op);
end $$;

-- Créer ou modifier une catégorie
create or replace function public.caisse_carte_categorie(p_token text, p_op text, p_cat jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; id_ uuid := nullif(p_cat->>'id', '')::uuid; n int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_carte_verifier(x.owner, x.employee_id, x.employe_nom, x.appareil_nom);
  if coalesce(trim(p_cat->>'nom'), '') = '' then raise exception 'Donne un nom à la catégorie.'; end if;
  if id_ is null then
    insert into caisse_categories (owner_id, nom, couleur, suite, logo, ordre)
    values (x.owner, left(trim(p_cat->>'nom'), 30), coalesce(nullif(p_cat->>'couleur', ''), '#2f6f4f'), coalesce((p_cat->>'suite')::int, 0),
      nullif(p_cat->>'logo', ''), coalesce((select max(ordre) + 1 from caisse_categories where owner_id = x.owner), 0));
  else
    update caisse_categories set nom = left(trim(p_cat->>'nom'), 30), couleur = coalesce(nullif(p_cat->>'couleur', ''), couleur),
      suite = coalesce((p_cat->>'suite')::int, suite), logo = case when p_cat ? 'logo' then nullif(p_cat->>'logo', '') else logo end,
      actif = coalesce((p_cat->>'actif')::boolean, actif)
    where id = id_ and owner_id = x.owner;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Catégorie introuvable.'; end if;
  end if;
  return caisse_carte(p_token, p_op);
end $$;

-- ------------------------------------------------------------------ Stock depuis la caisse
create or replace function public.caisse_stock_liste(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return caisse_stock_json(x.owner);
end $$;

-- Créer ou modifier un produit de stock
create or replace function public.caisse_stock_produit(p_token text, p_op text, p_stock jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; id_ uuid := nullif(p_stock->>'id', '')::uuid; s caisse_stock;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_carte_verifier(x.owner, x.employee_id, x.employe_nom, x.appareil_nom);
  if coalesce(trim(p_stock->>'nom'), '') = '' then raise exception 'Donne un nom au produit de stock.'; end if;
  if id_ is null then
    insert into caisse_stock (owner_id, nom, unite, mode, par_service, alerte, bloquer, ref_externe)
    values (x.owner, left(trim(p_stock->>'nom'), 40), coalesce(nullif(trim(p_stock->>'unite'), ''), 'pièce'), coalesce(p_stock->>'mode', 'general'),
      coalesce((p_stock->>'par_service')::numeric, 0), coalesce((p_stock->>'alerte')::numeric, 0), coalesce((p_stock->>'bloquer')::boolean, false),
      nullif(trim(p_stock->>'ref_externe'), ''))
    returning * into s;
    if coalesce((p_stock->>'quantite')::numeric, 0) <> 0 then
      perform caisse_stock_bouger(s.id, (p_stock->>'quantite')::numeric, 'inventaire', 'Stock de départ', x.employe_nom);
    end if;
  else
    update caisse_stock set nom = left(trim(p_stock->>'nom'), 40), unite = coalesce(nullif(trim(p_stock->>'unite'), ''), unite),
      mode = coalesce(p_stock->>'mode', mode), par_service = coalesce((p_stock->>'par_service')::numeric, par_service),
      alerte = coalesce((p_stock->>'alerte')::numeric, alerte), bloquer = coalesce((p_stock->>'bloquer')::boolean, bloquer),
      ref_externe = case when p_stock ? 'ref_externe' then nullif(trim(p_stock->>'ref_externe'), '') else ref_externe end,
      actif = coalesce((p_stock->>'actif')::boolean, actif), maj_le = now()
    where id = id_ and owner_id = x.owner returning * into s;
    if s.id is null then raise exception 'Produit de stock introuvable.'; end if;
  end if;
  return json_build_object('id', s.id, 'stock', caisse_stock_json(x.owner));
end $$;

-- Mouvement manuel : entrée (livraison), perte, inventaire (quantité comptée), ou nouveau service
create or replace function public.caisse_stock_mouvement(p_token text, p_op text, p_stock uuid, p_type text, p_quantite numeric, p_libelle text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; s caisse_stock;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'carte') and not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then
    raise exception 'Ton profil ne permet pas de gérer le stock.'; end if;
  select * into s from caisse_stock where id = p_stock and owner_id = x.owner and actif for update;
  if s.id is null then raise exception 'Produit de stock introuvable.'; end if;
  if p_quantite is null or p_quantite < 0 then raise exception 'Quantité incorrecte.'; end if;
  if p_type = 'entree' then perform caisse_stock_bouger(s.id, p_quantite, 'entree', coalesce(nullif(p_libelle, ''), 'Livraison'), x.employe_nom);
  elsif p_type = 'perte' then perform caisse_stock_bouger(s.id, -p_quantite, 'perte', coalesce(nullif(p_libelle, ''), 'Perte'), x.employe_nom);
  elsif p_type = 'inventaire' then perform caisse_stock_bouger(s.id, p_quantite - s.quantite, 'inventaire', coalesce(nullif(p_libelle, ''), 'Inventaire'), x.employe_nom);
  else raise exception 'Mouvement inconnu.'; end if;
  return caisse_stock_json(x.owner);
end $$;

-- Nouveau service : les produits « par service » repartent à leur quantité prévue
create or replace function public.caisse_stock_nouveau_service(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; s caisse_stock;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'carte') and not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then
    raise exception 'Ton profil ne permet pas de gérer le stock.'; end if;
  for s in select * from caisse_stock where owner_id = x.owner and actif and mode = 'service' for update loop
    perform caisse_stock_bouger(s.id, s.par_service - s.quantite, 'service', 'Nouveau service', x.employe_nom);
  end loop;
  return caisse_stock_json(x.owner);
end $$;

create or replace function public.caisse_stock_historique(p_token text, p_op text, p_stock uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return (select coalesce(json_agg(m order by m.cree_le desc), '[]'::json) from (
    select delta, apres, type, libelle, employe_nom, cree_le from caisse_stock_mouvements
    where owner_id = x.owner and stock_id = p_stock order by cree_le desc limit 60) m);
end $$;

-- Lien avec l'appli des factures (Brigade) : une livraison facturée entre en stock par la référence externe
create or replace function public.caisse_stock_facture(p_ref_externe text, p_quantite numeric, p_libelle text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); s caisse_stock;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select * into s from caisse_stock where owner_id = proprio and ref_externe = p_ref_externe and actif;
  if s.id is null then return json_build_object('ok', false, 'message', 'Aucun produit de stock avec cette référence.'); end if;
  return json_build_object('ok', true, 'quantite', caisse_stock_bouger(s.id, p_quantite, 'facture', coalesce(nullif(p_libelle, ''), 'Facture'), 'Brigade'));
end $$;

-- La caisse reçoit le stock de chaque article (badge « reste 3 », « épuisé »)
create or replace function public.caisse_stock_articles(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return (select coalesce(json_object_agg(a.id, json_build_object('reste', floor((s.quantite + 0.0001) / (a.stock_qte / greatest(1, a.stock_parts)))::int,
      'alerte', s.quantite <= s.alerte, 'bloquer', s.bloquer)), '{}'::json)
    from caisse_articles a join caisse_stock s on s.id = a.stock_id and s.actif where a.owner_id = x.owner and a.actif);
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_stock_bouger(uuid,numeric,text,text,text)', 'caisse_lignes_stock()', 'caisse_carte_verifier(uuid,uuid,text,text)', 'caisse_stock_json(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_carte(text,text)', 'caisse_carte_article(text,text,jsonb)', 'caisse_carte_ordre(text,text,uuid[])',
    'caisse_carte_categorie(text,text,jsonb)', 'caisse_stock_liste(text,text)', 'caisse_stock_produit(text,text,jsonb)',
    'caisse_stock_mouvement(text,text,uuid,text,numeric,text)', 'caisse_stock_nouveau_service(text,text)', 'caisse_stock_historique(text,text,uuid)',
    'caisse_stock_articles(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function public.caisse_stock_facture(text,numeric,text) from public, anon';
  execute 'grant execute on function public.caisse_stock_facture(text,numeric,text) to authenticated';
end $$;

select 'Caisse v10 installée : carte sur la caisse, stock, articles fractionnés' as resultat;
