-- =====================================================================
-- Brigade — v1 (ré-exécutable ; à exécuter après les scripts de la caisse)
-- Brigade (factures fournisseurs, prix, inventaire, food cost) vit dans le même projet Supabase
-- que la caisse et Schedule : même établissement, mêmes comptes (gérant, administrateurs, managers).
--
-- L'appli reprend telle quelle la base faite en artefact sur Claude. Elle range ses données
-- sous forme de documents (collection + identifiant + contenu JSON) : cette table les accueille,
-- établissement par établissement. Les tables relationnelles viendront quand l'appli sera stabilisée.
-- Les données fiscales de la caisse ne sont pas concernées.
-- =====================================================================

create table if not exists public.brigade_docs (
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  col text not null check (char_length(col) between 1 and 300),     -- ex. « prix », « data/users/<id>/compta/factures »
  id text not null check (char_length(id) between 1 and 200),
  data jsonb not null default '{}'::jsonb,
  maj_le timestamptz not null default now(),
  maj_par uuid default auth.uid(),
  primary key (owner_id, col, id)
);
create index if not exists brigade_docs_maj on public.brigade_docs (owner_id, col, maj_le desc);

-- Garde-fou de taille : un document ne dépasse pas 1 Mo
do $$ begin
  alter table public.brigade_docs add constraint brigade_docs_taille check (pg_column_size(data) < 1048576);
exception when duplicate_object then null; end $$;

alter table public.brigade_docs enable row level security;
revoke all on public.brigade_docs from anon;
grant select, insert, update, delete on public.brigade_docs to authenticated;
drop policy if exists brigade_docs_gerant on public.brigade_docs;
create policy brigade_docs_gerant on public.brigade_docs for all to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Fusion profonde de deux objets JSON (les sous-objets sont fusionnés, le reste remplacé)
create or replace function public.brigade_fusion(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select case
    when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
      coalesce((select jsonb_object_agg(k,
          case when a ? k and b ? k then public.brigade_fusion(a -> k, b -> k)
               when b ? k then b -> k else a -> k end)
        from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) ks), '{}'::jsonb)
    else b end;
$$;

-- Mise à jour partielle d'un document (fusion côté base, sans écraser ce qu'un autre appareil vient d'écrire)
create or replace function public.brigade_doc_maj(p_col text, p_id text, p_patch jsonb) returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  update brigade_docs set data = public.brigade_fusion(data, p_patch), maj_le = now(), maj_par = auth.uid()
    where owner_id = public.mon_etablissement() and col = p_col and id = p_id;
  if not found then raise exception 'Document introuvable.'; end if;
  return true;
end $$;

-- Qui suis-je pour Brigade : établissement, niveau, prénom
create or replace function public.brigade_moi() returns json
language plpgsql stable security definer set search_path = public as $$
declare e record; n text := public.mon_niveau();
begin
  if public.mon_etablissement() is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select first_name, last_name into e from employees where id = public.mon_employe_id();
  return json_build_object('etablissement', public.mon_etablissement(), 'niveau', n,
    'nom', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Chef'));
end $$;

revoke all on function public.brigade_fusion(jsonb, jsonb), public.brigade_doc_maj(text, text, jsonb), public.brigade_moi() from public, anon;
grant execute on function public.brigade_fusion(jsonb, jsonb), public.brigade_doc_maj(text, text, jsonb), public.brigade_moi() to authenticated;
