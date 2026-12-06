-- =====================================================================
-- Caisse du Bistrot — v11 (à exécuter APRÈS caisse_v10.sql, ré-exécutable)
-- • Postes de production configurables : Cuisine, Bar, Cave… (chaque produit est envoyé à un poste, ou nulle part)
-- • Écran cuisine / bar (cuisine.html) : les bons arrivent tout seuls, avec leur avancement
--   (à faire → en préparation → prêt → servi), sur un appareil autorisé, sans code serveur.
-- • Chaque envoi, réclame, annulation, ajout de quantité, changement de note ou transfert
--   après envoi crée un bon complémentaire au poste concerné : rien n'est effacé.
-- • La caisse voit les bons « prêts » et les marque servis.
-- Les bons de production sont des données de travail (pas des données fiscales) : ils sont purgés après 7 jours.
-- =====================================================================

-- ------------------------------------------------------------------ Postes de production
create table if not exists public.caisse_postes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  code text not null check (code ~ '^[a-z0-9_]{1,20}$' and code <> 'aucune' and code <> 'ticket'),
  nom text not null check (char_length(nom) between 1 and 20),
  couleur text not null default '#2f6f4f' check (couleur ~ '^#[0-9a-fA-F]{6}$'),
  ordre int not null default 0,
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  unique (owner_id, code)
);
alter table public.caisse_postes enable row level security;
revoke all on public.caisse_postes from anon;
grant select, insert, update on public.caisse_postes to authenticated;
drop policy if exists caisse_postes_lecture on public.caisse_postes;
create policy caisse_postes_lecture on public.caisse_postes for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists caisse_postes_ecriture on public.caisse_postes;
create policy caisse_postes_ecriture on public.caisse_postes for all to authenticated
  using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin());

-- Postes de départ (Cuisine, Bar) pour chaque établissement qui utilise déjà la caisse
create or replace function public.caisse_postes_defaut(p_owner uuid) returns void
language sql security definer set search_path = public as $$
  insert into caisse_postes (owner_id, code, nom, couleur, ordre) values
    (p_owner, 'cuisine', 'Cuisine', '#c0563b', 0), (p_owner, 'bar', 'Bar', '#3b6fc0', 1)
  on conflict (owner_id, code) do nothing;
$$;
do $$ declare o uuid; begin
  for o in select owner_id from caisse_parametres union select owner_id from caisse_articles loop
    perform caisse_postes_defaut(o);
  end loop;
end $$;

-- La destination d'un produit devient un code de poste (au lieu de cuisine/bar figés)
alter table public.caisse_articles drop constraint if exists caisse_articles_destination_check;
alter table public.caisse_articles add constraint caisse_articles_destination_check check (destination ~ '^[a-z0-9_]{1,20}$');

create or replace function public.caisse_articles_poste() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.destination = 'aucune' then return new; end if;
  if new.destination in ('cuisine', 'bar') then perform caisse_postes_defaut(new.owner_id); end if;
  if not exists (select 1 from caisse_postes where owner_id = new.owner_id and code = new.destination) then
    raise exception 'Poste de production inconnu : %', new.destination;
  end if;
  return new;
end $$;
drop trigger if exists caisse_articles_poste on public.caisse_articles;
create trigger caisse_articles_poste before insert or update of destination on public.caisse_articles
  for each row execute function public.caisse_articles_poste();

-- ------------------------------------------------------------------ Bons de production (écran cuisine / bar)
create table if not exists public.caisse_bons_poste (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  commande_id uuid references public.caisse_commandes(id) on delete set null,
  poste text not null,
  type text not null check (type in ('envoi', 'reclame', 'annulation', 'modification', 'transfert')),
  suite int,                                   -- pour une réclame : la suite réclamée
  table_nom text not null default '',
  ancienne_table text,                         -- si la commande a changé de table depuis
  couverts int not null default 0,
  serveur text not null default '',
  info text not null default '',               -- ex. « depuis la table 5 »
  lignes jsonb not null default '[]'::jsonb,   -- [{id, quantite, libelle, options, note, suite, place, demarre, fait, info}]
  statut text not null default 'a_faire' check (statut in ('a_faire', 'en_cours', 'pret', 'servi')),
  cree_le timestamptz not null default now(),
  commence_le timestamptz,
  pret_le timestamptz,
  servi_le timestamptz,
  maj_le timestamptz not null default now(),
  xact bigint not null default txid_current()  -- regroupe les lignes d'une même action
);
create index if not exists caisse_bons_poste_actifs on public.caisse_bons_poste (owner_id, poste, statut, cree_le);
create index if not exists caisse_bons_poste_commande on public.caisse_bons_poste (commande_id);
alter table public.caisse_bons_poste enable row level security;
revoke all on public.caisse_bons_poste from anon, authenticated;

-- Une ligne au format du bon
create or replace function public.caisse_bon_ligne(l caisse_lignes, p_quantite int, p_info text) returns jsonb
language sql immutable as $$
  select jsonb_build_object('id', l.id, 'quantite', p_quantite, 'libelle', l.libelle,
    'options', (select coalesce(string_agg(o->>'nom', ', '), '') from jsonb_array_elements(coalesce(l.options, '[]'::jsonb)) o),
    'note', coalesce(l.note, ''), 'suite', l.suite, 'place', coalesce(l.place, 0),
    'demarre', l.reclame_le is not null or coalesce(l.suite, 0) <= 1, 'fait', false, 'info', coalesce(p_info, ''));
$$;

-- Ajoute une ligne au bon de la même action (même transaction, même commande, même poste, même type), ou crée le bon
create or replace function public.caisse_bon_publier(l caisse_lignes, p_type text, p_quantite int, p_info text, p_bon_info text default '')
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
  insert into caisse_bons_poste (owner_id, commande_id, poste, type, suite, table_nom, couverts, serveur, info, lignes)
  values (l.owner_id, l.commande_id, l.destination, p_type, case when p_type = 'reclame' then l.suite end,
    coalesce((select nom from caisse_tables where id = c.table_id), nullif(c.libelle, ''), 'Comptoir'), coalesce(c.couverts, 0),
    coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where id = coalesce(c.employee_id, l.employee_id)), ''),
    coalesce(p_bon_info, ''), jsonb_build_array(caisse_bon_ligne(l, p_quantite, p_info)));
end $$;

-- Ce qui change sur une ligne déjà envoyée produit un bon complémentaire, sans toucher aux bons précédents
create or replace function public.caisse_lignes_bons() returns trigger
language plpgsql security definer set search_path = public as $$
declare ancienne text;
begin
  if coalesce(new.destination, 'aucune') = 'aucune' then return new; end if;
  if tg_op = 'INSERT' then return new; end if;
  -- 1. Envoi (une ligne réglée sans passer par l'envoi, comme une vente directe au comptoir, ne part pas en production)
  if old.envoye_le is null then
    if new.envoye_le is not null and new.statut = 'active' then perform caisse_bon_publier(new, 'envoi', new.quantite, ''); end if;
    return new;
  end if;
  if old.statut <> 'active' then return new; end if;
  -- 2. Annulation après envoi
  if new.statut = 'annulee' then perform caisse_bon_publier(new, 'annulation', new.quantite, new.motif); return new; end if;
  if new.statut <> 'active' then return new; end if;                 -- encaissement : rien à préparer
  -- 3. Articles transférés vers une autre table
  if new.commande_id <> old.commande_id then
    select coalesce(t.nom, nullif(c.libelle, ''), 'Comptoir') into ancienne from caisse_commandes c left join caisse_tables t on t.id = c.table_id where c.id = old.commande_id;
    perform caisse_bon_publier(new, 'transfert', new.quantite, '', 'depuis ' || ancienne);
    return new;
  end if;
  -- 4. Suite réclamée
  if old.reclame_le is null and new.reclame_le is not null then
    perform caisse_bon_publier(new, 'reclame', new.quantite, '');
    -- sur le bon d'envoi encore affiché, la ligne passe « à lancer »
    update caisse_bons_poste b set lignes = (select jsonb_agg(case when x->>'id' = new.id::text then jsonb_set(x, '{demarre}', 'true') else x end order by n)
        from jsonb_array_elements(b.lignes) with ordinality as e(x, n)), maj_le = now()
      where b.commande_id = new.commande_id and b.poste = new.destination and b.statut <> 'servi' and b.type = 'envoi'
        and b.lignes @> jsonb_build_array(jsonb_build_object('id', new.id));
    return new;
  end if;
  -- 5. Quantité ajoutée ou note changée après envoi (pas une division d'article ni un offert)
  if new.quantite > old.quantite and new.prix = old.prix and new.libelle = old.libelle then
    perform caisse_bon_publier(new, 'modification', new.quantite - old.quantite, 'en plus');
  elsif new.note is distinct from old.note and new.remise = old.remise and new.libelle = old.libelle then
    perform caisse_bon_publier(new, 'modification', new.quantite, 'nouvelle note');
  end if;
  return new;
end $$;
drop trigger if exists caisse_lignes_bons on public.caisse_lignes;
create trigger caisse_lignes_bons after update on public.caisse_lignes for each row execute function public.caisse_lignes_bons();

-- Table entière déplacée : les bons encore affichés suivent la commande
create or replace function public.caisse_commandes_bons() returns trigger
language plpgsql security definer set search_path = public as $$
declare nouveau text;
begin
  if new.table_id is not distinct from old.table_id and new.couverts = old.couverts then return new; end if;
  nouveau := coalesce((select nom from caisse_tables where id = new.table_id), nullif(new.libelle, ''), 'Comptoir');
  update caisse_bons_poste set
    ancienne_table = case when table_nom <> nouveau then coalesce(ancienne_table, table_nom) else ancienne_table end,
    table_nom = nouveau, couverts = new.couverts, maj_le = now()
  where commande_id = new.id and statut <> 'servi';
  return new;
end $$;
drop trigger if exists caisse_commandes_bons on public.caisse_commandes;
create trigger caisse_commandes_bons after update of table_id, couverts on public.caisse_commandes for each row execute function public.caisse_commandes_bons();

-- ------------------------------------------------------------------ Lecture des bons
create or replace function public.caisse_bon_json(b caisse_bons_poste) returns json
language sql stable as $$
  select json_build_object('id', b.id, 'poste', b.poste, 'type', b.type, 'suite', b.suite, 'table', b.table_nom, 'ancienne_table', b.ancienne_table,
    'couverts', b.couverts, 'serveur', b.serveur, 'info', b.info, 'lignes', b.lignes, 'statut', b.statut,
    'cree_le', b.cree_le, 'commence_le', b.commence_le, 'pret_le', b.pret_le, 'servi_le', b.servi_le, 'maj_le', b.maj_le);
$$;

-- Appareil autorisé (sans code serveur : l'écran cuisine reste allumé toute la journée)
create or replace function public.caisse_cuisine_proprio(p_token text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils;
begin
  a := caisse_appareil(p_token);
  if a.id is null then raise exception 'APPAREIL: Cet appareil n''est plus autorisé.'; end if;
  return a.owner_id;
end $$;

create or replace function public.caisse_postes(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_cuisine_proprio(p_token);
begin
  perform caisse_postes_defaut(proprio);
  return (select coalesce(json_agg(json_build_object('code', code, 'nom', nom, 'couleur', couleur) order by ordre, nom), '[]'::json)
    from caisse_postes where owner_id = proprio and actif);
end $$;

-- Bons à préparer pour les postes choisis (tous si null) ; p_servis : les 30 derniers servis, pour « rappeler » un bon
create or replace function public.caisse_cuisine_bons(p_token text, p_postes text[], p_servis boolean default false) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_cuisine_proprio(p_token);
begin
  update caisse_appareils set derniere_utilisation = now() where token_hash = caisse_sha(p_token) and derniere_utilisation < now() - interval '5 minutes';
  delete from caisse_bons_poste where owner_id = proprio and cree_le < now() - interval '7 days';
  if coalesce(p_servis, false) then
    return (select coalesce(json_agg(caisse_bon_json(b) order by b.servi_le desc), '[]'::json) from (
      select * from caisse_bons_poste where owner_id = proprio and statut = 'servi' and (p_postes is null or poste = any(p_postes))
      order by servi_le desc limit 30) b);
  end if;
  return (select coalesce(json_agg(caisse_bon_json(b) order by b.cree_le), '[]'::json) from caisse_bons_poste b
    where b.owner_id = proprio and b.statut <> 'servi' and (p_postes is null or b.poste = any(p_postes)));
end $$;

-- Avancement d'un bon : a_faire → en_cours → pret → servi (et retour en arrière possible)
create or replace function public.caisse_cuisine_statut(p_token text, p_bon uuid, p_statut text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_cuisine_proprio(p_token); b caisse_bons_poste;
begin
  if p_statut not in ('a_faire', 'en_cours', 'pret', 'servi') then raise exception 'Statut inconnu.'; end if;
  update caisse_bons_poste set statut = p_statut, maj_le = now(),
    commence_le = case when p_statut = 'en_cours' then coalesce(commence_le, now()) when p_statut = 'a_faire' then null else commence_le end,
    pret_le = case when p_statut in ('pret', 'servi') then coalesce(pret_le, now()) else null end,
    servi_le = case when p_statut = 'servi' then now() else null end,
    -- un bon terminé a toutes ses lignes faites
    lignes = case when p_statut in ('pret', 'servi') then (select coalesce(jsonb_agg(jsonb_set(x, '{fait}', 'true') order by n), '[]'::jsonb)
      from jsonb_array_elements(lignes) with ordinality e(x, n)) else lignes end
  where id = p_bon and owner_id = proprio returning * into b;
  if b.id is null then raise exception 'Bon introuvable.'; end if;
  return caisse_bon_json(b);
end $$;

-- Cocher / décocher une ligne d'un bon (repère du cuisinier)
create or replace function public.caisse_cuisine_ligne(p_token text, p_bon uuid, p_index int, p_fait boolean) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_cuisine_proprio(p_token); b caisse_bons_poste;
begin
  select * into b from caisse_bons_poste where id = p_bon and owner_id = proprio for update;
  if b.id is null then raise exception 'Bon introuvable.'; end if;
  if p_index is null or p_index < 0 or p_index >= jsonb_array_length(b.lignes) then raise exception 'Ligne introuvable.'; end if;
  update caisse_bons_poste set lignes = jsonb_set(lignes, array[p_index::text, 'fait'], to_jsonb(coalesce(p_fait, true))),
    statut = case when statut = 'a_faire' then 'en_cours' else statut end,
    commence_le = coalesce(commence_le, now()), maj_le = now()
  where id = b.id returning * into b;
  return caisse_bon_json(b);
end $$;

-- ------------------------------------------------------------------ Côté caisse : bons prêts à servir
create or replace function public.caisse_prets(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return (select coalesce(json_agg(caisse_bon_json(b) order by b.pret_le), '[]'::json) from caisse_bons_poste b
    where b.owner_id = x.owner and b.statut = 'pret' and b.type in ('envoi', 'reclame', 'modification', 'transfert'));
end $$;

create or replace function public.caisse_bon_servi(p_token text, p_op text, p_bon uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  update caisse_bons_poste set statut = 'servi', servi_le = now(), maj_le = now() where id = p_bon and owner_id = x.owner and statut = 'pret';
  return caisse_prets(p_token, p_op);
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_postes_defaut(uuid)', 'caisse_articles_poste()', 'caisse_bon_ligne(caisse_lignes,int,text)',
    'caisse_bon_publier(caisse_lignes,text,int,text,text)', 'caisse_lignes_bons()', 'caisse_commandes_bons()', 'caisse_bon_json(caisse_bons_poste)',
    'caisse_cuisine_proprio(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_postes(text)', 'caisse_cuisine_bons(text,text[],boolean)', 'caisse_cuisine_statut(text,uuid,text)',
    'caisse_cuisine_ligne(text,uuid,int,boolean)', 'caisse_prets(text,text)', 'caisse_bon_servi(text,text,uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v11 installée : postes de production et écran cuisine' as resultat;
