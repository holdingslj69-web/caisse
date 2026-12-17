-- =====================================================================
-- Caisse — v28 (ré-exécutable, après caisse_v27.sql)
--  1. Allergies de la table, affichées en tête de chaque bon cuisine / bar
--  2. Menus et formules : une formule = un prix, des étapes (entrée, plat, dessert…) ; le prix est réparti sur les plats
--     choisis au prorata de leur prix à la carte (chaque ligne garde son taux de TVA : ventilation exacte d'une formule mixte)
--  3. Happy hour : prix réduit par créneau ; boissons alcoolisées en réduction seulement si des boissons sans alcool
--     le sont aussi (article L3323-1 et R3351-2 du code de la santé publique)
--  4. Pourboires : proposition réglable ; un paiement par carte plus élevé que la note = pourboire, hors chiffre d'affaires,
--     rendu en espèces au serveur depuis le tiroir ; registre des pourboires par salarié ; fermeture de caisse corrigée
--  5. Réservations : carnet, client des Fidèles retrouvé par son nom ou son téléphone, fiche client et allergies sur la table
-- Rien ne change dans les tickets, les clôtures ni le journal scellé : les nouvelles données sont à côté.
-- Le pourboire n'est jamais compté dans le chiffre d'affaires ni dans la TVA (somme reversée intégralement au personnel).
-- =====================================================================

-- ================================================================== 1. Allergies sur les bons
alter table public.caisse_commandes add column if not exists allergies text[] not null default '{}';
alter table public.caisse_commandes add column if not exists allergies_note text not null default '';
alter table public.caisse_commandes drop constraint if exists caisse_commandes_allergies_check;
alter table public.caisse_commandes add constraint caisse_commandes_allergies_check
  check (allergies <@ array['gluten','crustaces','oeufs','poissons','arachides','soja','lait','fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques']::text[]
         and char_length(allergies_note) <= 120);
alter table public.caisse_bons_poste add column if not exists allergies text not null default '';

create or replace function public.caisse_allergies_texte(p_liste text[], p_note text) returns text
language sql immutable as $$
  select nullif(concat_ws(' · ',
    nullif(array_to_string(array(select case a when 'gluten' then 'Gluten' when 'crustaces' then 'Crustacés' when 'oeufs' then 'Œufs'
      when 'poissons' then 'Poissons' when 'arachides' then 'Arachides' when 'soja' then 'Soja' when 'lait' then 'Lait'
      when 'fruits_a_coque' then 'Fruits à coque' when 'celeri' then 'Céleri' when 'moutarde' then 'Moutarde' when 'sesame' then 'Sésame'
      when 'sulfites' then 'Sulfites' when 'lupin' then 'Lupin' when 'mollusques' then 'Mollusques' else a end from unnest(coalesce(p_liste, '{}')) a), ', '), ''),
    nullif(trim(coalesce(p_note, '')), '')), '');
$$;

-- Bon de production : même fonction que caisse_v11.sql, avec les allergies de la table
create or replace function public.caisse_bon_publier(l caisse_lignes, p_type text, p_quantite integer, p_info text, p_bon_info text default '')
returns void language plpgsql security definer set search_path = public as $$
declare c caisse_commandes; b uuid;
begin
  select id into b from caisse_bons_poste where xact = txid_current() and commande_id = l.commande_id and poste = l.destination and type = p_type
    and (p_type <> 'reclame' or suite = l.suite) limit 1;
  if b is not null then
    update caisse_bons_poste set lignes = lignes || caisse_bon_ligne(l, p_quantite, p_info), maj_le = now() where id = b;
    return;
  end if;
  select * into c from caisse_commandes where id = l.commande_id;
  insert into caisse_bons_poste (owner_id, commande_id, poste, type, suite, table_nom, couverts, serveur, info, lignes, allergies)
  values (l.owner_id, l.commande_id, l.destination, p_type, case when p_type = 'reclame' then l.suite end,
    coalesce((select nom from caisse_tables where id = c.table_id), nullif(c.libelle, ''), 'Comptoir'), coalesce(c.couverts, 0),
    coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where id = coalesce(c.employee_id, l.employee_id)), ''),
    coalesce(p_bon_info, ''), jsonb_build_array(caisse_bon_ligne(l, p_quantite, p_info)),
    coalesce(caisse_allergies_texte(c.allergies, c.allergies_note), ''));
end $$;

-- Bon vu par l'écran cuisine : même fonction que caisse_v11.sql, avec les allergies
create or replace function public.caisse_bon_json(b caisse_bons_poste) returns json language sql stable as $$
  select json_build_object('id', b.id, 'poste', b.poste, 'type', b.type, 'suite', b.suite, 'table', b.table_nom, 'ancienne_table', b.ancienne_table,
    'couverts', b.couverts, 'serveur', b.serveur, 'info', b.info, 'lignes', b.lignes, 'statut', b.statut, 'allergies', b.allergies,
    'cree_le', b.cree_le, 'commence_le', b.commence_le, 'pret_le', b.pret_le, 'servi_le', b.servi_le, 'maj_le', b.maj_le);
$$;

create or replace function public.caisse_commande_allergies(p_token text, p_op text, p_commande uuid, p_liste text[], p_note text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  update caisse_commandes set allergies = coalesce((select array_agg(distinct a) from unnest(coalesce(p_liste, '{}')) a), '{}'),
    allergies_note = left(trim(coalesce(p_note, '')), 120), maj_le = now() where id = c.id;
  -- Les bons déjà en cuisine pour cette table sont mis à jour tout de suite
  update caisse_bons_poste set allergies = coalesce((select caisse_allergies_texte(allergies, allergies_note) from caisse_commandes where id = c.id), ''), maj_le = now()
    where commande_id = c.id and statut <> 'servi';
  return caisse_commande_json(c.id);
end $$;

-- ================================================================== 2. Menus et formules
create table if not exists public.caisse_formules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 24),
  prix numeric(8,2) not null check (prix > 0 and prix < 10000),
  jours int[] not null default '{1,2,3,4,5,6,7}' check (jours <@ array[1,2,3,4,5,6,7]),
  debut time, fin time,                           -- vide = toute la journée
  couleur text check (couleur is null or couleur ~ '^#[0-9a-fA-F]{6}$'),
  ordre int not null default 0,
  actif boolean not null default true,
  cree_le timestamptz not null default now()
);
create table if not exists public.caisse_formule_etapes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  formule_id uuid not null references public.caisse_formules(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 30),
  ordre int not null default 0,
  categories uuid[] not null default '{}',
  articles uuid[] not null default '{}',
  obligatoire boolean not null default true,
  suite int not null default 0 check (suite between 0 and 5)
);
create index if not exists caisse_formule_etapes_f on public.caisse_formule_etapes (formule_id, ordre);

alter table public.caisse_lignes add column if not exists formule_id uuid references public.caisse_formules(id) on delete set null;
alter table public.caisse_lignes add column if not exists formule_groupe uuid;
alter table public.caisse_lignes add column if not exists formule_nom text;
alter table public.caisse_lignes add column if not exists promo text;

-- Une ligne de formule ne change pas de quantité (on ajoute ou on annule la formule)
create or replace function public.caisse_formule_quantite() returns trigger language plpgsql as $$
begin
  if old.formule_groupe is not null and new.quantite <> old.quantite then
    raise exception 'Formule : ajoute une autre formule ou annule celle-ci, sans changer la quantité d''un plat.';
  end if;
  return new;
end $$;
drop trigger if exists caisse_lignes_formule on public.caisse_lignes;
create trigger caisse_lignes_formule before update of quantite on public.caisse_lignes for each row execute function public.caisse_formule_quantite();

create or replace function public.caisse_formule_dispo(f caisse_formules, p_quand timestamptz default now()) returns boolean
language sql stable as $$
  select f.actif and extract(isodow from p_quand at time zone 'Europe/Paris')::int = any(f.jours)
    and (f.debut is null or f.fin is null or (case when f.debut <= f.fin
      then (p_quand at time zone 'Europe/Paris')::time between f.debut and f.fin
      else (p_quand at time zone 'Europe/Paris')::time >= f.debut or (p_quand at time zone 'Europe/Paris')::time <= f.fin end));
$$;

-- Formules proposées à la caisse
create or replace function public.caisse_formules_liste(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare a caisse_appareils := caisse_appareil(p_token);
begin
  if a.id is null then return '[]'::json; end if;
  return coalesce((select json_agg(json_build_object('id', f.id, 'nom', f.nom, 'prix', f.prix, 'couleur', f.couleur,
      'dispo', caisse_formule_dispo(f), 'horaires', case when f.debut is not null and f.fin is not null then to_char(f.debut, 'HH24"h"MI') || '–' || to_char(f.fin, 'HH24"h"MI') end,
      'etapes', (select coalesce(json_agg(json_build_object('id', e.id, 'nom', e.nom, 'obligatoire', e.obligatoire, 'suite', e.suite,
          'articles', (select coalesce(json_agg(ar.id order by ar.ordre, ar.nom), '[]'::json) from caisse_articles ar
                       where ar.owner_id = a.owner_id and ar.actif and (ar.id = any(e.articles) or ar.categorie_id = any(e.categories))))
        order by e.ordre), '[]'::json) from caisse_formule_etapes e where e.formule_id = f.id))
    order by f.ordre, f.nom) from caisse_formules f where f.owner_id = a.owner_id and f.actif), '[]'::json);
end $$;

-- Ajouter une formule à la note : p_choix = [{ "etape": id, "article": id, "options": [...], "note": "", "place": 0 }]
create or replace function public.caisse_ajouter_formule(p_token text, p_op text, p_commande uuid, p_formule uuid, p_choix jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; f caisse_formules; e caisse_formule_etapes; ch jsonb; art caisse_articles; grp caisse_options; o jsonb; g uuid; nb int;
  choix jsonb := '[]'::jsonb; somme numeric := 0; reparti numeric := 0; part numeric; i int := 0; n int; groupe uuid := gen_random_uuid();
  opts jsonb; supplement numeric;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not exists (select 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte') then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select * into f from caisse_formules where id = p_formule and owner_id = x.owner;
  if f.id is null or not f.actif then raise exception 'Formule introuvable.'; end if;
  if not caisse_formule_dispo(f) then raise exception 'La formule « % » n''est pas proposée à cette heure-ci.', f.nom; end if;
  -- Un choix par étape (obligatoire), au plus un pour une étape facultative, un article permis par l'étape
  for e in select * from caisse_formule_etapes where formule_id = f.id order by ordre loop
    n := (select count(*) from jsonb_array_elements(coalesce(p_choix, '[]'::jsonb)) c where (c->>'etape')::uuid = e.id);
    if n > 1 then raise exception 'Formule : un seul choix pour « % ».', e.nom; end if;
    if n = 0 and e.obligatoire then raise exception 'Formule : choisis « % ».', e.nom; end if;
    if n = 1 then
      select c into ch from jsonb_array_elements(p_choix) c where (c->>'etape')::uuid = e.id;
      select * into art from caisse_articles where id = (ch->>'article')::uuid and owner_id = x.owner and actif
        and (id = any(e.articles) or categorie_id = any(e.categories));
      if art.id is null then raise exception 'Formule : ce choix n''est pas permis pour « % ».', e.nom; end if;
      -- options et suppléments, comme un article seul
      opts := '[]'::jsonb; supplement := 0;
      foreach g in array art.options loop
        select * into grp from caisse_options where id = g and owner_id = x.owner;
        continue when grp.id is null;
        nb := 0;
        for o in select c from jsonb_array_elements(coalesce(ch->'options', '[]'::jsonb)) oo, jsonb_array_elements(grp.choix) c
            where (oo->>'groupe')::uuid = grp.id and c->>'nom' = oo->>'nom' loop
          nb := nb + 1;
          opts := opts || jsonb_build_object('groupe', grp.nom, 'nom', o->>'nom', 'prix', coalesce((o->>'prix')::numeric, 0));
          supplement := supplement + coalesce((o->>'prix')::numeric, 0);
        end loop;
        if nb < grp.min then raise exception '« % » : choisis %.', art.nom, lower(grp.nom); end if;
        if nb > grp.max then raise exception '« % » : trop de choix pour %.', art.nom, lower(grp.nom); end if;
      end loop;
      choix := choix || jsonb_build_object('article', art.id, 'nom', art.nom, 'prix', art.prix, 'tva', art.tva, 'destination', art.destination,
        'options', opts, 'supplement', supplement, 'note', left(coalesce(ch->>'note', ''), 60), 'suite', e.suite,
        'place', greatest(0, least(40, coalesce((ch->>'place')::int, 0))));
      somme := somme + art.prix;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(coalesce(p_choix, '[]'::jsonb))) <> jsonb_array_length(choix) then
    raise exception 'Formule : un choix ne correspond à aucune étape.'; end if;
  n := jsonb_array_length(choix);
  if n = 0 then raise exception 'Formule vide.'; end if;
  -- Répartition du prix de la formule au prorata des prix à la carte (le dernier plat prend l'arrondi)
  for ch in select * from jsonb_array_elements(choix) loop
    i := i + 1;
    part := case when i = n then f.prix - reparti
                 when somme > 0 then round(f.prix * (ch->>'prix')::numeric / somme, 2)
                 else round(f.prix / n, 2) end;
    reparti := reparti + part;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options, place,
        formule_id, formule_groupe, formule_nom)
    values (x.owner, p_commande, (ch->>'article')::uuid, left(f.nom || ' · ' || (ch->>'nom'), 40), part + (ch->>'supplement')::numeric,
      (ch->>'tva')::numeric, ch->>'destination', 1, ch->>'note', x.employee_id, (ch->>'suite')::int, ch->'options', (ch->>'place')::int,
      f.id, groupe, f.nom);
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $$;

-- ================================================================== 3. Happy hour
create table if not exists public.caisse_happy_hours (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null default 'Happy hour' check (char_length(nom) between 1 and 30),
  jours int[] not null default '{1,2,3,4,5,6,7}' check (jours <@ array[1,2,3,4,5,6,7]),
  debut time not null, fin time not null,
  type text not null check (type in ('pourcent', 'moins', 'prix')),   -- −x %, −x €, ou prix fixe
  valeur numeric(8,2) not null check (valeur > 0),
  alcool_categories uuid[] not null default '{}', alcool_articles uuid[] not null default '{}',
  sans_alcool_categories uuid[] not null default '{}', sans_alcool_articles uuid[] not null default '{}',
  actif boolean not null default true,
  cree_le timestamptz not null default now(),
  check (type <> 'pourcent' or valeur < 100),
  -- Loi : des boissons alcoolisées à prix réduit imposent aussi des boissons sans alcool à prix réduit
  constraint caisse_happy_hours_sans_alcool check (
    (cardinality(alcool_categories) + cardinality(alcool_articles)) = 0
    or (cardinality(sans_alcool_categories) + cardinality(sans_alcool_articles)) > 0)
);

create or replace function public.caisse_happy_hour_prix(p_owner uuid, a caisse_articles, p_quand timestamptz default now())
returns table (prix numeric, nom text) language sql stable as $$
  select case h.type when 'pourcent' then round(a.prix * (1 - h.valeur / 100), 2)
                     when 'moins' then greatest(0, a.prix - h.valeur)
                     else least(a.prix, h.valeur) end, h.nom
  from caisse_happy_hours h
  where h.owner_id = p_owner and h.actif
    and extract(isodow from p_quand at time zone 'Europe/Paris')::int = any(h.jours)
    and (case when h.debut <= h.fin then (p_quand at time zone 'Europe/Paris')::time between h.debut and h.fin
              else (p_quand at time zone 'Europe/Paris')::time >= h.debut or (p_quand at time zone 'Europe/Paris')::time <= h.fin end)
    and (a.id = any(h.alcool_articles || h.sans_alcool_articles) or a.categorie_id = any(h.alcool_categories || h.sans_alcool_categories))
  order by 1 limit 1;
$$;

-- Ajouter des articles : même fonction que caisse_v4.sql, avec le prix happy hour quand il s'applique
create or replace function public.caisse_ajouter(p_token text, p_op text, p_commande uuid, p_lignes jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; l jsonb; art caisse_articles; grp caisse_options; ch jsonb; opts jsonb; supplement numeric; n int := 0; nb int; g uuid;
  hh record; prix numeric; lib text; promo text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not exists (select 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte') then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if jsonb_array_length(coalesce(p_lignes, '[]'::jsonb)) > 60 then raise exception 'Trop d''articles d''un coup.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    select * into art from caisse_articles where id = (l->>'article')::uuid and owner_id = x.owner and actif;
    if art.id is null then raise exception 'Article introuvable (la carte a peut-être changé, recharge la caisse).'; end if;
    -- Options : chaque choix doit exister dans un groupe rattaché à l'article ; prix des suppléments repris de la carte
    opts := '[]'::jsonb; supplement := 0;
    foreach g in array art.options loop
      select * into grp from caisse_options where id = g and owner_id = x.owner;
      continue when grp.id is null;
      nb := 0;
      for ch in select c from jsonb_array_elements(coalesce(l->'options', '[]'::jsonb)) o, jsonb_array_elements(grp.choix) c
          where (o->>'groupe')::uuid = grp.id and c->>'nom' = o->>'nom' loop
        nb := nb + 1;
        opts := opts || jsonb_build_object('groupe', grp.nom, 'nom', ch->>'nom', 'prix', coalesce((ch->>'prix')::numeric, 0));
        supplement := supplement + coalesce((ch->>'prix')::numeric, 0);
      end loop;
      if nb < grp.min then raise exception '« % » : choisis %.', art.nom, lower(grp.nom); end if;
      if nb > grp.max then raise exception '« % » : trop de choix pour %.', art.nom, lower(grp.nom); end if;
    end loop;
    prix := art.prix; lib := art.nom; promo := null;
    select * into hh from caisse_happy_hour_prix(x.owner, art);
    if hh.prix is not null and hh.prix < art.prix then
      prix := hh.prix; promo := hh.nom; lib := left(art.nom, 35) || ' (HH)';
    end if;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options, place, promo)
    values (x.owner, p_commande, art.id, lib, prix + supplement, art.tva, art.destination,
      greatest(1, least(999, coalesce((l->>'quantite')::int, 1))), left(coalesce(l->>'note', ''), 60), x.employee_id,
      greatest(0, least(5, coalesce((l->>'suite')::int, 0))), opts, greatest(0, least(40, coalesce((l->>'place')::int, 0))), promo);
    n := n + 1;
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $$;

-- Happy hour en cours (bandeau de la caisse)
create or replace function public.caisse_happy_hour_actuelle(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare a caisse_appareils := caisse_appareil(p_token);
begin
  if a.id is null then return null; end if;
  return (select json_build_object('nom', h.nom, 'fin', to_char(h.fin, 'HH24"h"MI'),
      'articles', (select coalesce(json_agg(json_build_object('id', ar.id, 'prix', (select p.prix from caisse_happy_hour_prix(a.owner_id, ar) p))), '[]'::json)
                   from caisse_articles ar where ar.owner_id = a.owner_id and ar.actif
                     and (ar.id = any(h.alcool_articles || h.sans_alcool_articles) or ar.categorie_id = any(h.alcool_categories || h.sans_alcool_categories))))
    from caisse_happy_hours h
    where h.owner_id = a.owner_id and h.actif and extract(isodow from now() at time zone 'Europe/Paris')::int = any(h.jours)
      and (case when h.debut <= h.fin then (now() at time zone 'Europe/Paris')::time between h.debut and h.fin
                else (now() at time zone 'Europe/Paris')::time >= h.debut or (now() at time zone 'Europe/Paris')::time <= h.fin end)
    order by h.debut limit 1);
end $$;

-- ================================================================== Note de la table : même fonction que caisse_v5.sql, avec allergies, formules et happy hour
create or replace function public.caisse_commande_json(p_commande uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'maj_le', c.maj_le, 'addition_le', c.addition_le, 'regle', c.regle,
    'client', c.client_nom, 'client_lie', c.client_jeton is not null,
    'allergies', c.allergies, 'allergies_note', c.allergies_note,
    'serveur', coalesce(e.first_name, ''), 'serveur_id', c.employee_id,
    'lignes', (select coalesce(json_agg(json_build_object('id', l.id, 'article', l.article_id, 'libelle', l.libelle, 'prix', l.prix, 'tva', l.tva,
        'destination', l.destination, 'quantite', l.quantite, 'remise', l.remise, 'note', l.note, 'suite', l.suite, 'place', l.place, 'options', l.options,
        'envoye', l.envoye_le is not null, 'reclame', l.reclame_le is not null,
        'formule', l.formule_nom, 'formule_groupe', l.formule_groupe, 'promo', l.promo,
        'montant', round(l.prix * l.quantite * (1 - l.remise / 100), 2)) order by l.suite, l.created_at), '[]'::json)
      from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'),
    'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
  from caisse_commandes c left join caisse_tables tb on tb.id = c.table_id left join employees e on e.id = c.employee_id
  where c.id = p_commande;
$$;

-- ================================================================== 4. Pourboires
alter table public.caisse_parametres add column if not exists pourboires jsonb not null
  default '{"proposer": false, "taux": [5, 10, 15], "rendre_especes": true}';

create table if not exists public.caisse_pourboires (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  jour date not null,
  ticket_id uuid references public.caisse_tickets(id),
  commande_id uuid,
  employee_id uuid references public.employees(id) on delete set null,   -- serveur de la table (bénéficiaire)
  beneficiaire_nom text not null default '',
  montant numeric(8,2) not null check (montant > 0 and montant <= 500),
  moyen text not null default 'cb' check (moyen in ('cb')),
  rendu_especes boolean not null default true,
  operateur_nom text not null default '', appareil_nom text not null default '',
  cree_le timestamptz not null default now()
);
create index if not exists caisse_pourboires_jour on public.caisse_pourboires (owner_id, jour);
create or replace function public.caisse_pourboires_fige() returns trigger language plpgsql as $$
begin raise exception 'Un pourboire enregistré ne se modifie pas et ne se supprime pas.'; end $$;
drop trigger if exists caisse_pourboires_fige on public.caisse_pourboires;
create trigger caisse_pourboires_fige before update or delete on public.caisse_pourboires for each row execute function public.caisse_pourboires_fige();
alter table public.caisse_pourboires enable row level security;
revoke all on public.caisse_pourboires from anon, authenticated;
grant select on public.caisse_pourboires to authenticated;
drop policy if exists caisse_pourboires_lecture on public.caisse_pourboires;
create policy caisse_pourboires_lecture on public.caisse_pourboires for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

create or replace function public.caisse_pourboires_reglages(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare a caisse_appareils := caisse_appareil(p_token);
begin
  if a.id is null then return null; end if;
  return (select coalesce(pourboires, '{"proposer": false, "taux": [5, 10, 15], "rendre_especes": true}'::jsonb) from caisse_parametres where owner_id = a.owner_id);
end $$;

-- Encaisser avec un pourboire par carte : la vente est encaissée normalement (ticket, sans le pourboire),
-- puis le pourboire est noté pour le serveur de la table, dans la même opération
create or replace function public.caisse_encaisser_pourboire(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb, p_pourboire numeric)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; r json; pb numeric := round(coalesce(p_pourboire, 0), 2); ben employees; rendre boolean;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if pb < 0 or pb > 500 then raise exception 'Pourboire impossible.'; end if;
  if pb > 0 and not exists (select 1 from jsonb_array_elements(coalesce(p_reglements, '[]'::jsonb)) g where g->>'mode' = 'cb') then
    raise exception 'Le pourboire se donne avec un paiement par carte.'; end if;
  r := caisse_encaisser_lignes(p_token, p_op, p_commande, p_reglements, p_lignes);
  if pb > 0 then
    select * into ben from employees where id = coalesce(c.employee_id, x.employee_id);
    select coalesce((pourboires->>'rendre_especes')::boolean, true) into rendre from caisse_parametres where owner_id = x.owner;
    insert into caisse_pourboires (owner_id, jour, ticket_id, commande_id, employee_id, beneficiaire_nom, montant, rendu_especes, operateur_nom, appareil_nom)
    values (x.owner, caisse_jour(x.owner, now()), ((r->'ticket')->>'id')::uuid, c.id, ben.id, coalesce(trim(ben.first_name || ' ' || left(ben.last_name, 1)), ''),
      pb, coalesce(rendre, true), x.employe_nom, x.appareil_nom);
    perform caisse_journaliser(x.owner, 'pourboire',
      format('Pourboire par carte de %s € pour %s (ticket n°%s)%s', to_char(pb, 'FM999990.00'), coalesce(ben.first_name, 'l''équipe'),
        (r->'ticket')->>'numero', case when coalesce(rendre, true) then ', rendu en espèces depuis le tiroir' else '' end),
      x.employe_nom, x.appareil_nom, jsonb_build_object('montant', pb, 'ticket', (r->'ticket')->>'id'));
  end if;
  return (r::jsonb || jsonb_build_object('pourboire', pb, 'pourboire_especes', case when pb > 0 and coalesce(rendre, true) then pb else 0 end))::json;
end $$;

create or replace function public.caisse_pourboires_jour(p_owner uuid, p_jour date) returns jsonb
language sql stable as $$
  select jsonb_build_object('cb', coalesce(sum(montant), 0), 'rendus_especes', coalesce(sum(montant) filter (where rendu_especes), 0),
    'nombre', count(*), 'par_salarie', coalesce((select jsonb_object_agg(b, m) from (select beneficiaire_nom b, sum(montant) m from caisse_pourboires
      where owner_id = p_owner and jour = p_jour group by 1) s), '{}'::jsonb))
  from caisse_pourboires where owner_id = p_owner and jour = p_jour;
$$;

-- Fermeture : même fonction que caisse_v21.sql, avec les pourboires du jour
create or replace function public.caisse_fermeture_preparer(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; derniere caisse_fermetures; o caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  o := caisse_ouverture_en_cours(x.owner);
  return json_build_object(
    'jour', j,
    'totaux', caisse_totaux(x.owner, j, j),
    'pourboires', caisse_pourboires_jour(x.owner, j),
    'fond_initial', coalesce(o.fond_compte, derniere.fond_laisse, 0),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom) end,
    'derniere', case when derniere.id is not null then json_build_object('numero', derniere.numero, 'jour', derniere.jour, 'cree_le', derniere.cree_le) end,
    'journee_deja_cloturee', caisse_jour(x.owner, now()) > caisse_jour_naturel(x.owner, now()),
    'deja_aujourdhui', (select count(*) from caisse_fermetures where owner_id = x.owner and jour = j),
    'tables_ouvertes', (select coalesce(json_agg(json_build_object('nom', coalesce(t.nom, c.libelle), 'serveur', coalesce(e.first_name, ''),
        'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
        order by c.ouverte_le), '[]'::json)
      from caisse_commandes c left join caisse_tables t on t.id = c.table_id left join employees e on e.id = c.employee_id
      where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')));
end $$;

-- Même fonction que caisse_v21.sql : le terminal de carte contient aussi les pourboires (attendus en plus en carte),
-- et les pourboires rendus en espèces sont sortis du tiroir (attendus en moins en espèces)
create or replace function public.caisse_fermeture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; z caisse_clotures; fin_journee boolean := coalesce((p_donnees->>'fin_de_journee')::boolean, true); tot jsonb; derniere caisse_fermetures; f caisse_fermetures; n bigint;
  billets jsonb := '{}'; k text; v numeric; especes_comptees numeric := 0;
  fond_initial numeric; sorties numeric; theo jsonb; compte jsonb; ecarts jsonb; m text; pb jsonb;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  if fin_journee and j = caisse_jour_naturel(x.owner, now()) then
    select count(*) into n from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
      and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active');
    if n > 0 then raise exception 'TABLES: % table(s) encore ouverte(s) avec des articles : encaisse-les avant la fin de journée (ou fais une fin de service).', n; end if;
    perform caisse_liberer_tables_vides(x.owner, x.employe_nom, x.appareil_nom);
  end if;
  tot := caisse_totaux(x.owner, j, j);
  pb := caisse_pourboires_jour(x.owner, j);
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  fond_initial := round(greatest(0, coalesce((p_donnees->>'fond_initial')::numeric, (caisse_ouverture_en_cours(x.owner)).fond_compte, derniere.fond_laisse, 0)), 2);
  sorties := round(greatest(0, coalesce((p_donnees->>'sorties')::numeric, 0)), 2);
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); especes_comptees := especes_comptees + k::numeric * v; end if;
  end loop;
  if (p_donnees->>'especes_total') is not null and billets = '{}'::jsonb then
    especes_comptees := round(greatest(0, (p_donnees->>'especes_total')::numeric), 2);
  end if;
  theo := jsonb_build_object('especes', round(fond_initial + coalesce((tot->'reglements'->>'especes')::numeric, 0) - sorties
    - coalesce((pb->>'rendus_especes')::numeric, 0), 2));
  compte := jsonb_build_object('especes', round(especes_comptees, 2));
  foreach m in array array['cb', 'titre_resto', 'cheque', 'autre'] loop
    theo := theo || jsonb_build_object(m, round(coalesce((tot->'reglements'->>m)::numeric, 0)
      + case when m = 'cb' then coalesce((pb->>'cb')::numeric, 0) else 0 end, 2));
    compte := compte || jsonb_build_object(m, round(coalesce((p_donnees->'compte'->>m)::numeric, (theo->>m)::numeric, 0), 2));
  end loop;
  select jsonb_object_agg(key, round((compte->>key)::numeric - value::numeric, 2)) into ecarts from jsonb_each_text(theo);
  perform caisse_compteurs_verrou(x.owner);
  select coalesce(max(numero), 0) + 1 into n from caisse_fermetures where owner_id = x.owner;
  insert into caisse_fermetures (owner_id, numero, jour, employe_nom, appareil_nom, totaux, billets, compte, theorique, ecarts,
      fond_initial, sorties, sorties_libelle, fond_laisse, remise_banque, tables_ouvertes, commentaire)
    values (x.owner, n, j, x.employe_nom, x.appareil_nom, tot || jsonb_build_object('pourboires', pb), billets, compte, theo, ecarts, fond_initial, sorties,
      left(coalesce(p_donnees->>'sorties_libelle', ''), 120),
      round(least(especes_comptees, greatest(0, coalesce((p_donnees->>'fond_laisse')::numeric, fond_initial))), 2),
      round(especes_comptees - least(especes_comptees, greatest(0, coalesce((p_donnees->>'fond_laisse')::numeric, fond_initial))), 2),
      (select count(*) from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
         and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')),
      left(coalesce(p_donnees->>'commentaire', ''), 200))
    returning * into f;
  perform caisse_journaliser(x.owner, 'fermeture_caisse',
    format('Fermeture de caisse n°%s du %s : CA %s €, écart espèces %s €', f.numero, to_char(j, 'DD/MM/YYYY'), tot->>'total_ttc', ecarts->>'especes'),
    x.employe_nom, x.appareil_nom, jsonb_build_object('fermeture', f.id, 'ecarts', ecarts, 'remise_banque', f.remise_banque));
  if fin_journee then z := caisse_fin_de_journee(x.owner, j, x.employe_nom, x.appareil_nom); end if;
  return (to_jsonb(f) || jsonb_build_object('cumul', (select cumul from caisse_compteurs where owner_id = x.owner),
    'fin_de_journee', z.id is not null,
    'cloture', case when z.id is not null then jsonb_build_object('numero', z.numero, 'jour', z.debut, 'hash', z.hash, 'totaux', z.totaux) end,
    'message', case when fin_journee and z.id is null then 'La journée du ' || to_char(caisse_jour_naturel(x.owner, now()), 'DD/MM/YYYY')
      || ' est déjà clôturée : cette fermeture vaut fin de service, ses ventes iront dans la clôture de la journée suivante.' end))::json;
end $$;

-- ================================================================== 5. Réservations
create table if not exists public.caisse_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  jour date not null,
  heure time not null,
  nom text not null check (char_length(nom) between 1 and 60),
  telephone text not null default '' check (char_length(telephone) <= 20),
  couverts int not null check (couverts between 1 and 99),
  table_id uuid references public.caisse_tables(id) on delete set null,
  notes text not null default '' check (char_length(notes) <= 300),        -- occasion, préférences de placement…
  allergies text[] not null default '{}',
  allergies_note text not null default '' check (char_length(allergies_note) <= 120),
  client_jeton text check (client_jeton is null or client_jeton ~ '^[0-9a-f]{32}$'),   -- carte des Fidèles (si le client en a une)
  client_prenom text,
  statut text not null default 'prevue' check (statut in ('prevue', 'arrivee', 'annulee', 'absent')),
  commande_id uuid references public.caisse_commandes(id) on delete set null,
  source text not null default 'telephone' check (source in ('telephone', 'sur_place', 'internet', 'autre')),
  cree_par text not null default '',
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint caisse_reservations_allergies_check check (allergies <@ array['gluten','crustaces','oeufs','poissons','arachides','soja','lait','fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques']::text[])
);
create index if not exists caisse_reservations_jour on public.caisse_reservations (owner_id, jour, heure);
alter table public.caisse_reservations enable row level security;
revoke all on public.caisse_reservations from anon, authenticated;
grant select on public.caisse_reservations to authenticated;
drop policy if exists caisse_reservations_lecture on public.caisse_reservations;
create policy caisse_reservations_lecture on public.caisse_reservations for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- RGPD : allergies effacées 2 jours après le repas ; nom et téléphone effacés 1 an après (le nombre de couverts reste pour les statistiques)
create or replace function public.caisse_reservations_menage(p_owner uuid) returns void language sql security definer set search_path = public as $$
  update caisse_reservations set allergies = '{}', allergies_note = '' where owner_id = p_owner and jour < current_date - 2 and (allergies <> '{}' or allergies_note <> '');
  update caisse_reservations set nom = 'Client', telephone = '', notes = '', client_jeton = null, client_prenom = null
    where owner_id = p_owner and jour < current_date - 365 and nom <> 'Client';
$$;

create or replace function public.caisse_resa_json(r caisse_reservations) returns jsonb language sql stable as $$
  select jsonb_build_object('id', r.id, 'jour', r.jour, 'heure', to_char(r.heure, 'HH24:MI'), 'nom', r.nom, 'telephone', r.telephone,
    'couverts', r.couverts, 'table_id', r.table_id, 'table', (select nom from caisse_tables where id = r.table_id), 'notes', r.notes,
    'allergies', r.allergies, 'allergies_note', r.allergies_note, 'fidele', r.client_jeton is not null, 'client_jeton', r.client_jeton, 'client_prenom', r.client_prenom,
    'statut', r.statut, 'commande_id', r.commande_id, 'source', r.source, 'cree_par', r.cree_par);
$$;

create or replace function public.caisse_reservations_liste(p_token text, p_op text, p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_reservations_menage(x.owner);
  if p_fin < p_debut or p_fin - p_debut > 62 then raise exception 'Période trop longue.'; end if;
  return coalesce((select json_agg(caisse_resa_json(r) order by r.jour, r.heure, r.nom) from caisse_reservations r
    where r.owner_id = x.owner and r.jour between p_debut and p_fin), '[]'::json);
end $$;

create or replace function public.caisse_reservation_enregistrer(p_token text, p_op text, p_resa jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; r caisse_reservations; id_ uuid := nullif(p_resa->>'id', '')::uuid; t uuid := nullif(p_resa->>'table_id', '')::uuid;
  jeton text := nullif(lower(p_resa->>'client_jeton'), '');
begin
  select * into x from caisse_ctx(p_token, p_op);
  if t is not null and not exists (select 1 from caisse_tables where id = t and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
  if (p_resa->>'jour')::date < caisse_jour_naturel(x.owner, now()) - 1 then raise exception 'Date passée.'; end if;
  if id_ is null then
    insert into caisse_reservations (owner_id, jour, heure, nom, telephone, couverts, table_id, notes, allergies, allergies_note, client_jeton, client_prenom, source, cree_par)
    values (x.owner, (p_resa->>'jour')::date, (p_resa->>'heure')::time, trim(p_resa->>'nom'), left(trim(coalesce(p_resa->>'telephone', '')), 20),
      (p_resa->>'couverts')::int, t, left(trim(coalesce(p_resa->>'notes', '')), 300),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_resa->'allergies', '[]'::jsonb))), '{}'), left(trim(coalesce(p_resa->>'allergies_note', '')), 120),
      jeton, nullif(left(trim(coalesce(p_resa->>'client_prenom', '')), 40), ''), coalesce(nullif(p_resa->>'source', ''), 'telephone'), x.employe_nom)
    returning * into r;
  else
    update caisse_reservations set jour = (p_resa->>'jour')::date, heure = (p_resa->>'heure')::time, nom = trim(p_resa->>'nom'),
      telephone = left(trim(coalesce(p_resa->>'telephone', '')), 20), couverts = (p_resa->>'couverts')::int, table_id = t,
      notes = left(trim(coalesce(p_resa->>'notes', '')), 300),
      allergies = coalesce(array(select jsonb_array_elements_text(coalesce(p_resa->'allergies', '[]'::jsonb))), '{}'),
      allergies_note = left(trim(coalesce(p_resa->>'allergies_note', '')), 120),
      client_jeton = jeton, client_prenom = nullif(left(trim(coalesce(p_resa->>'client_prenom', '')), 40), ''),
      source = coalesce(nullif(p_resa->>'source', ''), source), maj_le = now()
    where id = id_ and owner_id = x.owner and statut = 'prevue' returning * into r;
    if r.id is null then raise exception 'Réservation introuvable ou déjà installée.'; end if;
  end if;
  return caisse_resa_json(r)::json;
end $$;

create or replace function public.caisse_reservation_statut(p_token text, p_op text, p_resa uuid, p_statut text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; r caisse_reservations;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_statut not in ('prevue', 'annulee', 'absent') then raise exception 'Statut inconnu.'; end if;
  update caisse_reservations set statut = p_statut, maj_le = now() where id = p_resa and owner_id = x.owner and statut <> 'arrivee' returning * into r;
  if r.id is null then raise exception 'Réservation introuvable ou déjà installée.'; end if;
  return caisse_resa_json(r)::json;
end $$;

-- Installer les clients : ouvre (ou reprend) la note de la table avec les couverts, les allergies et la carte des Fidèles
create or replace function public.caisse_reservation_installer(p_token text, p_op text, p_resa uuid, p_table uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; r caisse_reservations; c json; cid uuid; t uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into r from caisse_reservations where id = p_resa and owner_id = x.owner;
  if r.id is null then raise exception 'Réservation introuvable.'; end if;
  if r.statut = 'arrivee' and r.commande_id is not null then return caisse_commande_json(r.commande_id); end if;
  t := coalesce(p_table, r.table_id);
  c := caisse_commande_ouvrir(p_token, p_op, t, case when t is null then left(r.nom, 30) else '' end, r.couverts);
  cid := (c->>'id')::uuid;
  update caisse_commandes set couverts = greatest(couverts, r.couverts),
    allergies = (select coalesce(array_agg(distinct a), '{}') from unnest(allergies || r.allergies) a),
    allergies_note = left(concat_ws(' · ', nullif(allergies_note, ''), nullif(r.allergies_note, '')), 120),
    client_jeton = coalesce(client_jeton, r.client_jeton), client_nom = coalesce(client_nom, r.client_prenom), maj_le = now()
  where id = cid;
  update caisse_reservations set statut = 'arrivee', commande_id = cid, table_id = t, maj_le = now() where id = r.id;
  return caisse_commande_json(cid);
end $$;

-- Retrouver un client des Fidèles par son nom, son prénom ou son téléphone (fonction caisse_chercher de l'appli fidélité)
create or replace function public.caisse_fidele_chercher(p_token text, p_op text, p_texte text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if char_length(trim(coalesce(p_texte, ''))) < 3 then return '[]'::jsonb; end if;
  return caisse_fidelite_appel(x.owner, 'caisse_chercher', jsonb_build_object('p_texte', left(trim(p_texte), 40)));
end $$;

-- Fiche d'un client des Fidèles d'une réservation (avant même qu'il soit à table)
create or replace function public.caisse_fidele_fiche(p_token text, p_op text, p_jeton text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if coalesce(p_jeton, '') !~ '^[0-9a-f]{32}$' then raise exception 'Carte inconnue.'; end if;
  return caisse_fidelite_appel(x.owner, 'caisse_fiche', jsonb_build_object('p_qr', p_jeton))
    || jsonb_build_object('visites_resa', (select count(*) from caisse_reservations where owner_id = x.owner and client_jeton = p_jeton and statut = 'arrivee'),
       'notes_resa', (select coalesce(jsonb_agg(jsonb_build_object('jour', jour, 'notes', notes) order by jour desc), '[]'::jsonb)
         from (select jour, notes from caisse_reservations where owner_id = x.owner and client_jeton = p_jeton and notes <> '' order by jour desc limit 5) s));
end $$;

-- ================================================================== Gestion (ordinateur) : formules et happy hours
do $$ declare t text; begin
  foreach t in array array['caisse_formules', 'caisse_formule_etapes', 'caisse_happy_hours'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I_lecture on public.%I', t, t);
    execute format('create policy %I_lecture on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t, t);
    execute format('drop policy if exists %I_ecriture on public.%I', t, t);
    execute format('create policy %I_ecriture on public.%I for all to authenticated using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin())', t, t);
  end loop;
end $$;

-- Droits des fonctions : appareils de caisse (jeton) seulement, comme les autres fonctions de la caisse
do $$ declare f text; begin
  foreach f in array array['caisse_commande_allergies(text,text,uuid,text[],text)', 'caisse_formules_liste(text)', 'caisse_ajouter_formule(text,text,uuid,uuid,jsonb)',
    'caisse_ajouter(text,text,uuid,jsonb)', 'caisse_happy_hour_actuelle(text)', 'caisse_pourboires_reglages(text)',
    'caisse_encaisser_pourboire(text,text,uuid,jsonb,jsonb,numeric)', 'caisse_fermeture_preparer(text,text)', 'caisse_fermeture_valider(text,text,jsonb)',
    'caisse_reservations_liste(text,text,date,date)', 'caisse_reservation_enregistrer(text,text,jsonb)', 'caisse_reservation_statut(text,text,uuid,text)',
    'caisse_reservation_installer(text,text,uuid,uuid)', 'caisse_fidele_chercher(text,text,text)', 'caisse_fidele_fiche(text,text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_bon_publier(caisse_lignes,text,integer,text,text)', 'caisse_happy_hour_prix(uuid,caisse_articles,timestamptz)',
    'caisse_pourboires_jour(uuid,date)', 'caisse_reservations_menage(uuid)', 'caisse_formule_dispo(caisse_formules,timestamptz)', 'caisse_resa_json(caisse_reservations)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v28 installée : allergies sur les bons, formules, happy hour, pourboires, réservations' as resultat;
