-- =====================================================================
-- Suite vendue v1 (ré-exécutable) : à exécuter EN DERNIER, après tous les scripts de Schedule (v30 compris), de la caisse et des modules.
--  - Hygiène, Brigade, Documents, La Carte, Ma Com' : on ajoute et on modifie seulement si le module est payé (ou en essai).
--    Contrôlé dans la base, table par table. Lire, exporter et supprimer restent toujours possibles.
--  - Caisse, site, boutique, Verbatim : fermés pour les restaurants clients (pas au catalogue).
--  - Chaque restaurant ne voit que sa propre identité ; compteur d'IA par restaurant ; export par module ; effacement d'un client parti.
-- Le Bistrot (établissement « interne », ou base sans version vendue) : rien ne change.
-- Relancer ce script après acces_v1, caisse_v24, carte_v1 ou aide_v1, qui redéfinissent des fonctions reprises ici.
-- =====================================================================
do $$ begin if to_regprocedure('public.module_ok(uuid,text)') is null then raise exception 'Exécuter d''abord v30.sql (dépôt Schedule).'; end if; end $$;

-- Un restaurant client (et non le Bistrot) ?
create or replace function public.suite_client(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from etablissements where owner_id = p_owner and statut <> 'interne');
$$;
create or replace function public.suite_ouvert(p_owner uuid, p_modules text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.suite_client(p_owner) or exists (select 1 from unnest(p_modules) m where public.module_ok(p_owner, m));
$$;
revoke all on function public.suite_client(uuid), public.suite_ouvert(uuid, text[]) from public, anon;
grant execute on function public.suite_client(uuid), public.suite_ouvert(uuid, text[]) to authenticated, service_role;

-- ------------------------------------------------------------------ Garde des tables
-- Argument 1 : modules qui ouvrent la table. Argument 2 : modules qui peuvent y écrire par leurs propres fonctions
-- (ex. une livraison validée dans Hygiène range son bon dans les documents de Brigade).
-- Après l'écriture et non avant : « on conflict do nothing » à l'ouverture d'un module expiré ne doit pas empêcher de lire.
create or replace function public.suite_garde() returns trigger
language plpgsql as $$
declare direct boolean := current_user in ('authenticated', 'anon');
begin
  if not direct and auth.uid() is null and tg_op = 'UPDATE' then return null; end if;    -- tâches automatiques de la base
  if public.suite_ouvert(new.owner_id, string_to_array(case when direct then tg_argv[0] else coalesce(tg_argv[1], tg_argv[0]) end, ',')) then return null; end if;
  raise exception 'ABONNEMENT: Ce module n''est pas dans ton abonnement (Réglages › Mes modules). Tes données restent consultables et exportables.';
end $$;
do $$ declare r record; a text; b text; begin
  for r in select t.tablename as t from pg_tables t where t.schemaname = 'public'
      and (t.tablename ~ '^(hyg|carte|macom|ged|brigade|site|boutique|verbatim)_' or t.tablename in ('caisse_commandes', 'caisse_tickets', 'caisse_ouvertures', 'caisse_appareils', 'caisse_reservations', 'caisse_articles'))
      and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tablename and c.column_name = 'owner_id') loop
    b := null;
    a := case when r.t like 'hyg\_%' then 'hygiene' when r.t like 'macom\_%' then 'macom'
      when r.t like 'ged\_%' then 'documents,brigade' when r.t like 'carte\_%' then 'carte' when r.t like 'brigade\_%' then 'brigade' else 'caisse' end;
    if r.t = 'brigade_docs' then b := 'brigade,documents,hygiene,carte'; elsif a = 'carte' then b := 'carte,brigade'; end if;
    execute format('drop trigger if exists suite_garde on public.%I', r.t);
    execute format('create trigger suite_garde after insert or update on public.%I for each row execute function public.suite_garde(%L%s)', r.t, a, case when b is null then '' else ', ' || quote_literal(b) end);
  end loop;
end $$;

-- Fichiers : même règle pour les dépôts
create or replace function public.suite_fichier_ok(p_bucket text, p_nom text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_bucket when 'hygiene' then public.suite_ouvert(public.mon_etablissement(), array['hygiene'])
    when 'macom' then public.suite_ouvert(public.mon_etablissement(), array['macom'])
    when 'ged' then public.suite_ouvert(public.mon_etablissement(), array['documents', 'brigade'])
    when 'site' then not public.suite_client(public.mon_etablissement()) else true end;
$$;
revoke all on function public.suite_fichier_ok(text, text) from public, anon;
grant execute on function public.suite_fichier_ok(text, text) to authenticated;
drop policy if exists suite_depots on storage.objects;
create policy suite_depots on storage.objects as restrictive for insert to authenticated with check (public.suite_fichier_ok(bucket_id, name));

-- ------------------------------------------------------------------ Accès : pas de caisse ni de site pour un client
create or replace function public.acces_appli(p_appli text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare n text := public.mon_niveau(); o uuid := public.mon_etablissement();
begin
  if o is null or n is null or n = 'aucun' then return false; end if;
  if p_appli in ('caisse', 'gestion', 'site', 'verbatim') and public.suite_client(o) then return false; end if;
  if n = 'proprietaire' then return true; end if;
  return public.acces_employe(o, public.mon_employe_id(), p_appli);
end $$;
revoke all on function public.acces_appli(text) from public, anon;
grant execute on function public.acces_appli(text) to authenticated;

-- La Carte ne propose la caisse maison que là où elle existe vraiment
create or replace function public.carte_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('carte') then raise exception 'La Carte est réservée au gérant et aux responsables.'; end if;
  insert into carte_reglages (owner_id) values (o) on conflict (owner_id) do nothing;
  return json_build_object('etablissement', o, 'caisse', not public.suite_client(o)
    and to_regclass('public.caisse_articles') is not null and to_regclass('public.caisse_categories') is not null);
end $$;

-- ------------------------------------------------------------------ Identité du restaurant : la sienne, jamais celle d'un autre
-- L'ancienne fonction publique (une seule fiche dans la base) reste pour le Bistrot.
create or replace function public.caisse_infos_legales() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('enseigne', nullif(trim(p.enseigne), ''), 'raison_sociale', nullif(trim(p.raison_sociale), ''), 'forme_capital', nullif(trim(p.forme_capital), ''),
      'adresse', nullif(trim(p.adresse), ''), 'code_postal_ville', nullif(trim(p.code_postal_ville), ''), 'telephone', nullif(trim(p.telephone), ''),
      'siret', nullif(trim(p.siret), ''), 'rcs', nullif(trim(p.rcs), ''), 'tva_intra', nullif(trim(p.tva_intra), ''),
      'directeur_publication', nullif(trim(p.legal->>'directeur_publication'), ''), 'email_contact', nullif(trim(p.legal->>'email_contact'), ''),
      'mediateur', nullif(trim(p.legal->>'mediateur'), ''), 'hebergement_donnees', nullif(trim(p.legal->>'hebergement_donnees'), ''),
      'editeur', nullif(trim(p.attestation->>'editeur_raison'), ''),
      'maj', coalesce(p.legal->>'maj', to_char(p.updated_at at time zone 'Europe/Paris', 'YYYY-MM-DD')))
  from caisse_parametres p
  where case when public.mon_etablissement() is not null then p.owner_id = public.mon_etablissement()
    else (select count(*) from caisse_parametres) = 1 and not exists (select 1 from etablissements where statut <> 'interne') end;
$$;
revoke all on function public.caisse_infos_legales() from public;
grant execute on function public.caisse_infos_legales() to anon, authenticated;

create or replace function public.suite_identite(p jsonb default null) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); s text := regexp_replace(coalesce(p->>'siret', ''), '\s', '', 'g');
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  if p is not null then
    if coalesce(trim(p->>'enseigne'), '') = '' then raise exception 'Indique le nom de ton restaurant.'; end if;
    if s <> '' and s !~ '^\d{14}$' then raise exception 'Le SIRET a 14 chiffres.'; end if;
    insert into caisse_parametres (owner_id) values (o) on conflict (owner_id) do nothing;
    update caisse_parametres set enseigne = left(trim(p->>'enseigne'), 60), raison_sociale = left(trim(coalesce(p->>'raison_sociale', '')), 80), adresse = left(trim(coalesce(p->>'adresse', '')), 80),
      code_postal_ville = left(trim(coalesce(p->>'code_postal_ville', '')), 60), telephone = left(trim(coalesce(p->>'telephone', '')), 20), siret = s, updated_at = now() where owner_id = o;
  end if;
  return coalesce(public.caisse_infos_legales(), json_build_object('enseigne', (select nom from etablissements where owner_id = o)));
end $$;
revoke all on function public.suite_identite(jsonb) from public, anon;
grant execute on function public.suite_identite(jsonb) to authenticated;

-- ------------------------------------------------------------------ IA : un compteur par restaurant et par mois (le coût reste maîtrisé)
create table if not exists public.suite_ia (owner_id uuid not null references auth.users(id) on delete cascade, mois date not null, nombre int not null default 0, primary key (owner_id, mois));
alter table public.suite_ia enable row level security;
revoke all on public.suite_ia from anon, authenticated;
-- 400 comprises par restaurant ; 400 de plus avec l'option « Plus d'IA » payée (module « iaplus », jamais pendant l'essai)
create or replace function public.suite_ia_limite(p_owner uuid) returns int
language sql stable security definer set search_path = public as $$
  select 400 + case when exists (select 1 from suite_abonnements a where a.owner_id = p_owner and a.module = 'iaplus' and a.actif_jusqu + public.abonnement_jours_grace() >= current_date) then 400 else 0 end;
$$;
create or replace function public.suite_ia_etat() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  return json_build_object('nombre', coalesce((select nombre from suite_ia where owner_id = o and mois = date_trunc('month', now() at time zone 'Europe/Paris')::date), 0),
    'limite', case when public.suite_client(o) then public.suite_ia_limite(o) end);
end $$;
revoke all on function public.suite_ia_limite(uuid), public.suite_ia_etat() from public, anon;
grant execute on function public.suite_ia_etat() to authenticated;
create or replace function public.suite_ia_compter() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); m date := date_trunc('month', now() at time zone 'Europe/Paris')::date; n int;
begin
  perform public.brigade_moi();       -- droits de la personne (refuse un salarié sans accès)
  if not public.suite_client(o) then return json_build_object('ok', true); end if;
  if not public.suite_ouvert(o, array['brigade', 'documents', 'carte', 'macom', 'hygiene']) then raise exception 'ABONNEMENT: Aucun module avec IA dans ton abonnement.'; end if;
  insert into suite_ia as x (owner_id, mois, nombre) values (o, m, 1) on conflict (owner_id, mois) do update set nombre = x.nombre + 1 where x.nombre < public.suite_ia_limite(o) returning nombre into n;
  if n is null then raise exception 'IA_LIMITE: Tu as utilisé les % aides de l''IA du mois. Elles reviennent le 1er. D''ici là, la saisie à la main marche toujours ; le gérant peut aussi ajouter « Plus d''IA » (Réglages › Mes modules).', public.suite_ia_limite(o); end if;
  return json_build_object('ok', true, 'nombre', n, 'limite', public.suite_ia_limite(o));
end $$;
revoke all on function public.suite_ia_compter() from public, anon;
grant execute on function public.suite_ia_compter() to authenticated;

-- ------------------------------------------------------------------ Export d'un module (portabilité, fin de contrat)
create or replace function public.suite_export(p_module text) returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); r jsonb := '{}'; t text; n jsonb; prefixe text;
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  prefixe := case p_module when 'hygiene' then 'hyg_' when 'brigade' then 'brigade_' when 'documents' then 'ged_' when 'carte' then 'carte_' when 'macom' then 'macom_' end;
  if prefixe is null then raise exception 'Module inconnu.'; end if;
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'owner_id' and x.table_type = 'BASE TABLE' and starts_with(c.table_name, prefixe) order by 1 loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''sonde_cle''), ''[]'') from public.%I x where owner_id = $1', t) into n using o;
    r := r || jsonb_build_object(t, n);
  end loop;
  return json_build_object('module', p_module, 'exporte_le', now(), 'donnees', r, 'note', 'Les fichiers (photos, factures) se téléchargent depuis le module.');
end $$;
revoke all on function public.suite_export(text) from public, anon;
grant execute on function public.suite_export(text) to authenticated;

select 'Suite v1 installée : modules vendus séparément' as resultat;
