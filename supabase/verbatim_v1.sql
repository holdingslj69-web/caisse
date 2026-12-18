-- ======================================================================
-- Le Bistrot — VERBATIM v1 : comptes rendus de réunion (ré-exécutable)
-- On transcrit un rendez-vous (dictée du navigateur ou texte collé), l'IA gratuite du Worker « brigade-ia » rédige
-- le compte rendu (résumé, points clés, décisions, actions, chiffres), puis on pose des questions sur la réunion.
-- Confidentialité : chaque compte rendu n'est visible QUE par la personne qui l'a créé (gérant ou responsable).
-- RGPD : les personnes présentes doivent être prévenues (case obligatoire, enregistrée) ; les entretiens d'embauche
-- sont effacés automatiquement 2 ans après (durée maximale conseillée par la CNIL pour un candidat non retenu).
-- ======================================================================
create table if not exists public.verbatim_reunions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  titre text not null default '' check (char_length(titre) <= 120),
  modele text not null default 'libre' check (modele in ('fournisseur', 'conseil', 'equipe', 'entretien', 'libre')),
  participants text not null default '' check (char_length(participants) <= 300),
  personnes_prevenues boolean not null check (personnes_prevenues),
  transcription text not null check (char_length(transcription) between 1 and 200000),
  duree_s int not null default 0 check (duree_s between 0 and 86400),
  compte_rendu jsonb,
  questions jsonb not null default '[]'::jsonb,
  actions_faites jsonb not null default '{}'::jsonb,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint verbatim_taille check (pg_column_size(compte_rendu) < 200000 and pg_column_size(questions) < 200000)
);
create index if not exists verbatim_reunions_user on public.verbatim_reunions (user_id, cree_le desc);
alter table public.verbatim_reunions enable row level security;
revoke all on public.verbatim_reunions from anon, authenticated;
grant select, insert, update, delete on public.verbatim_reunions to authenticated;
drop policy if exists verbatim_mes_reunions on public.verbatim_reunions;
create policy verbatim_mes_reunions on public.verbatim_reunions for all to authenticated
  using (user_id = auth.uid() and owner_id = public.mon_etablissement() and public.acces_appli('verbatim'))
  with check (user_id = auth.uid() and owner_id = public.mon_etablissement() and public.acces_appli('verbatim'));

create or replace function public.verbatim_maj() returns trigger language plpgsql as $$
begin
  new.maj_le := now();
  if tg_op = 'UPDATE' then new.user_id := old.user_id; new.owner_id := old.owner_id; new.cree_le := old.cree_le; end if;   -- on ne change pas de propriétaire
  return new;
end $$;
drop trigger if exists verbatim_maj on public.verbatim_reunions;
create trigger verbatim_maj before insert or update on public.verbatim_reunions for each row execute function public.verbatim_maj();

-- Ouverture de l'appli : qui suis-je, et ménage RGPD (entretiens d'embauche de plus de 2 ans)
create or replace function public.verbatim_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); n int;
begin
  if o is null or auth.uid() is null or not public.acces_appli('verbatim') then raise exception 'Verbatim est réservé au gérant et aux responsables.'; end if;
  delete from verbatim_reunions where owner_id = o and modele = 'entretien' and cree_le < now() - interval '2 years';
  select count(*) into n from verbatim_reunions where user_id = auth.uid() and owner_id = o;
  return json_build_object('owner', o, 'reunions', n);
end $$;
revoke all on function public.verbatim_moi() from public, anon;
grant execute on function public.verbatim_moi() to authenticated;

-- Envoi du compte rendu par e-mail (depuis la messagerie du gérant) : historique des envois
alter table public.verbatim_reunions add column if not exists envois jsonb not null default '[]'::jsonb;

-- E-mail professionnel facultatif du salarié (pour lui envoyer un compte rendu) — même table que Schedule
alter table public.employees add column if not exists email text;
alter table public.employees drop constraint if exists employees_email_format;
alter table public.employees add constraint employees_email_format check (email is null or (char_length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));

-- Destinataires proposés : salariés actifs (avec ou sans e-mail) et fournisseurs de Brigade qui ont un e-mail
create or replace function public.verbatim_destinataires() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('verbatim') then raise exception 'Réservé au gérant et aux responsables.'; end if;
  return json_build_object(
    'salaries', coalesce((select json_agg(json_build_object('id', e.id, 'nom', trim(e.first_name || ' ' || coalesce(e.last_name, '')), 'poste', coalesce(nullif(e.poste, ''), e.role), 'email', e.email) order by e.first_name)
      from employees e where e.owner_id = o and e.active), '[]'::json),
    'fournisseurs', coalesce((select json_agg(json_build_object('id', d.id, 'nom', d.data->>'nom', 'email', d.data->>'email') order by d.data->>'nom')
      from brigade_docs d where d.owner_id = o and d.col = 'fournisseurs' and coalesce(d.data->>'email', '') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'), '[]'::json));
end $$;

create or replace function public.verbatim_email_salarie(p_employe uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); e text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if o is null or not public.acces_appli('verbatim') then raise exception 'Réservé au gérant et aux responsables.'; end if;
  if e is not null and e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide.'; end if;
  update employees set email = e where id = p_employe and owner_id = o;
  if not found then raise exception 'Salarié introuvable.'; end if;
end $$;
revoke all on function public.verbatim_destinataires(), public.verbatim_email_salarie(uuid, text) from public, anon;
grant execute on function public.verbatim_destinataires(), public.verbatim_email_salarie(uuid, text) to authenticated;

select 'Verbatim v1 installé' as resultat;
