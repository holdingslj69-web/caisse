-- ======================================================================
-- Le Bistrot — DOCUMENTS (GED) v1 : factures fournisseurs et autres documents, classés et retrouvables (ré-exécutable)
-- • Fichier d'origine gardé tel quel (photo, PDF, Factur-X, XML UBL/CII) dans le stockage privé « ged », avec son empreinte SHA-256
-- • Classement : type, fournisseur, date, numéro, montants, mots-clés ; recherche plein texte
-- • Brigade y range automatiquement chaque facture importée (lien brigade_facture_id) : depuis un produit, on retrouve ses factures
-- • Conservation : une facture ou un avoir ne peut pas être supprimé avant 10 ans (art. L123-22 du Code de commerce) ;
--   le fichier et son empreinte ne se modifient jamais (seul le classement se corrige).
-- Accès : case « Documents » (acces_appli('documents') : gérant et responsables par défaut).
-- ======================================================================
create table if not exists public.ged_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  type text not null default 'facture' check (type in ('facture', 'avoir', 'bl', 'ndf', 'devis', 'contrat', 'releve', 'administratif', 'autre')),
  titre text not null default '' check (char_length(titre) <= 160),
  fournisseur text not null default '' check (char_length(fournisseur) <= 120),
  fournisseur_id text not null default '' check (char_length(fournisseur_id) <= 200),
  date_doc date,
  numero text not null default '' check (char_length(numero) <= 80),
  montant_ht numeric(12,2),
  montant_ttc numeric(12,2),
  mots text not null default '' check (char_length(mots) <= 4000),
  format text not null default '' check (char_length(format) <= 30),       -- Factur-X, UBL, CII, PDF, photo…
  chemin text not null check (chemin ~ '^[0-9a-f-]{36}/'),
  nom_fichier text not null default '' check (char_length(nom_fichier) <= 200),
  mime text not null default '' check (char_length(mime) <= 100),
  taille int not null default 0 check (taille between 0 and 20971520),
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  source text not null default 'import' check (source in ('import', 'brigade', 'email', 'plateforme')),
  brigade_facture_id text,
  cree_le timestamptz not null default now(),
  cree_par text not null default '',
  maj_le timestamptz not null default now(),
  recherche tsvector generated always as (to_tsvector('french', coalesce(titre, '') || ' ' || coalesce(fournisseur, '') || ' ' || coalesce(numero, '') || ' ' || coalesce(mots, '') || ' ' || coalesce(format, ''))) stored,
  unique (owner_id, empreinte)
);
create index if not exists ged_documents_classement on public.ged_documents (owner_id, fournisseur, date_doc desc);
create index if not exists ged_documents_brigade on public.ged_documents (owner_id, brigade_facture_id) where brigade_facture_id is not null;
create index if not exists ged_documents_recherche on public.ged_documents using gin (recherche);
alter table public.ged_documents enable row level security;
revoke all on public.ged_documents from anon, authenticated;
grant select, insert, update, delete on public.ged_documents to authenticated;
drop policy if exists ged_documents_equipe on public.ged_documents;
create policy ged_documents_equipe on public.ged_documents for all to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('documents'))
  with check (owner_id = public.mon_etablissement() and public.acces_appli('documents'));

-- Garde-fous : le fichier ne change jamais ; factures et avoirs gardés 10 ans
create or replace function public.ged_garde() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if left(new.chemin, 37) <> new.owner_id::text || '/' then raise exception 'Fichier rangé hors du dossier de l''établissement.'; end if;
    new.cree_par := coalesce(nullif(new.cree_par, ''), (select trim(first_name || ' ' || left(coalesce(last_name, ''), 1)) from employees where user_id = auth.uid() limit 1), 'Gérant');
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.chemin is distinct from old.chemin or new.empreinte is distinct from old.empreinte or new.owner_id is distinct from old.owner_id
       or new.taille is distinct from old.taille or new.cree_le is distinct from old.cree_le then
      raise exception 'Le fichier d''origine ne se modifie pas : seul le classement peut être corrigé.';
    end if;
    new.maj_le := now();
    return new;
  end if;
  if old.type in ('facture', 'avoir') and coalesce(old.date_doc, old.cree_le::date) > current_date - interval '10 years' then
    raise exception 'Une facture se garde 10 ans (Code de commerce) : elle ne peut pas être supprimée avant le %.', to_char(coalesce(old.date_doc, old.cree_le::date) + interval '10 years', 'DD/MM/YYYY');
  end if;
  return old;
end $$;
drop trigger if exists ged_garde on public.ged_documents;
create trigger ged_garde before insert or update or delete on public.ged_documents for each row execute function public.ged_garde();

-- Recherche et classement (fournisseur › année › mois) côté base
create or replace function public.ged_chercher(p_texte text default '', p_type text default '', p_fournisseur text default '', p_annee int default null, p_limite int default 300)
returns json language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); q tsquery;
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé (case « Documents » de l''Espace gérant › Accès équipe).'; end if;
  if coalesce(trim(p_texte), '') <> '' then q := websearch_to_tsquery('french', p_texte); end if;
  return coalesce((select json_agg(x) from (
    select d.id, d.type, d.titre, d.fournisseur, d.fournisseur_id, d.date_doc, d.numero, d.montant_ht, d.montant_ttc, d.mots, d.format, d.chemin, d.nom_fichier, d.mime, d.taille,
           d.source, d.brigade_facture_id, d.cree_le, d.cree_par
    from ged_documents d
    where d.owner_id = o
      and (q is null or d.recherche @@ q or d.numero ilike '%' || trim(p_texte) || '%' or d.fournisseur ilike '%' || trim(p_texte) || '%')
      and (coalesce(p_type, '') = '' or d.type = p_type)
      and (coalesce(p_fournisseur, '') = '' or d.fournisseur = p_fournisseur)
      and (p_annee is null or extract(year from coalesce(d.date_doc, d.cree_le::date)) = p_annee)
    order by coalesce(d.date_doc, d.cree_le::date) desc, d.cree_le desc
    limit least(greatest(coalesce(p_limite, 300), 1), 1000)) x), '[]'::json);
end $$;

create or replace function public.ged_resume() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé (case « Documents » de l''Espace gérant › Accès équipe).'; end if;
  return json_build_object(
    'total', (select count(*) from ged_documents where owner_id = o),
    'octets', (select coalesce(sum(taille), 0) from ged_documents where owner_id = o),
    'fournisseurs', coalesce((select json_agg(json_build_object('nom', fournisseur, 'n', n, 'dernier', dernier) order by fournisseur) from (
        select fournisseur, count(*) n, max(coalesce(date_doc, cree_le::date)) dernier from ged_documents where owner_id = o and fournisseur <> '' group by fournisseur) f), '[]'::json),
    'annees', coalesce((select json_agg(a order by a desc) from (select distinct extract(year from coalesce(date_doc, cree_le::date))::int a from ged_documents where owner_id = o) y), '[]'::json));
end $$;

create or replace function public.ged_moi() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé (case « Documents » de l''Espace gérant › Accès équipe).'; end if;
  return json_build_object('owner', o, 'a_classer', (select count(*) from ged_documents where owner_id = o and fournisseur = '' and type in ('facture', 'avoir', 'bl')));
end $$;

revoke all on function public.ged_chercher(text, text, text, int, int), public.ged_resume(), public.ged_moi() from public, anon;
grant execute on function public.ged_chercher(text, text, text, int, int), public.ged_resume(), public.ged_moi() to authenticated;

-- Stockage privé « ged » : dossier = établissement
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('ged', 'ged', false, 20971520)
    on conflict (id) do update set public = false, file_size_limit = 20971520;
    execute 'drop policy if exists ged_fichiers_lire on storage.objects';
    execute $p$create policy ged_fichiers_lire on storage.objects for select to authenticated
      using (bucket_id = 'ged' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('documents'))$p$;
    execute 'drop policy if exists ged_fichiers_deposer on storage.objects';
    execute $p$create policy ged_fichiers_deposer on storage.objects for insert to authenticated
      with check (bucket_id = 'ged' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('documents'))$p$;
    -- suppression d'un fichier : seulement s'il appartient à un document qui peut être supprimé (pas une facture de moins de 10 ans)
    execute 'drop policy if exists ged_fichiers_supprimer on storage.objects';
    execute $p$create policy ged_fichiers_supprimer on storage.objects for delete to authenticated
      using (bucket_id = 'ged' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('documents')
        and exists (select 1 from public.ged_documents d where d.chemin = name and d.owner_id = public.mon_etablissement()
          and (d.type not in ('facture', 'avoir') or coalesce(d.date_doc, d.cree_le::date) <= current_date - interval '10 years')))$p$;
  end if;
end $$;

select 'Documents (GED) v1 installé' as resultat;
