-- =====================================================================
-- Mode d'emploi et problèmes signalés — v1 (ré-exécutable, après acces_v1.sql)
-- Page « Mode d'emploi » (aide/) : recherche, assistant, et signalement d'un problème à l'administrateur.
-- Chaque problème est enregistré ici (Espace gérant › Problèmes), envoyé par e-mail si possible,
-- et toujours annoncé par une alerte Schedule (cloche + notification du téléphone des responsables).
-- =====================================================================

create table if not exists public.aide_reglages (
  owner_id uuid primary key default public.mon_etablissement() references auth.users(id) on delete cascade,
  email_admin text not null default '' check (char_length(email_admin) <= 200 and (email_admin = '' or email_admin ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  envoi_email boolean not null default true,
  maj_le timestamptz not null default now()
);

create table if not exists public.aide_signalements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  cree_le timestamptz not null default now(),
  cree_par uuid default auth.uid(),
  auteur text not null default '' check (char_length(auteur) <= 80),          -- prénom et initiale, rien de plus
  appli text not null default '' check (char_length(appli) <= 40),
  question text not null default '' check (char_length(question) <= 2000),
  resume text not null default '' check (char_length(resume) <= 300),
  cause text not null default '' check (char_length(cause) <= 1000),
  solution text not null default '' check (char_length(solution) <= 3000),
  urgence text not null default 'normale' check (urgence in ('basse', 'normale', 'haute')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and length(details::text) <= 6000),  -- version, appareil, erreurs techniques
  email text not null default 'non' check (email in ('non', 'envoye', 'activation', 'echec')),
  statut text not null default 'ouvert' check (statut in ('ouvert', 'regle')),
  regle_le timestamptz,
  note_admin text not null default '' check (char_length(note_admin) <= 1000)
);
create index if not exists aide_signalements_date on public.aide_signalements (owner_id, cree_le desc);

alter table public.aide_reglages enable row level security;
alter table public.aide_signalements enable row level security;
revoke all on public.aide_reglages, public.aide_signalements from anon;
grant select, update on public.aide_reglages to authenticated;
grant select, insert, update, delete on public.aide_signalements to authenticated;

drop policy if exists aide_reglages_lire on public.aide_reglages;
create policy aide_reglages_lire on public.aide_reglages for select to authenticated using (owner_id = public.mon_etablissement());
drop policy if exists aide_reglages_modifier on public.aide_reglages;
create policy aide_reglages_modifier on public.aide_reglages for update to authenticated
  using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin());

-- Tout le monde (de l'établissement) peut signaler ; on voit les siens, et tous si on a la case « Problèmes »
drop policy if exists aide_sig_ajouter on public.aide_signalements;
create policy aide_sig_ajouter on public.aide_signalements for insert to authenticated
  with check (owner_id = public.mon_etablissement() and cree_par = auth.uid() and statut = 'ouvert');
drop policy if exists aide_sig_lire on public.aide_signalements;
create policy aide_sig_lire on public.aide_signalements for select to authenticated
  using (owner_id = public.mon_etablissement() and (cree_par = auth.uid() or public.acces_appli('problemes')));
drop policy if exists aide_sig_modifier on public.aide_signalements;
create policy aide_sig_modifier on public.aide_signalements for update to authenticated
  using (owner_id = public.mon_etablissement() and (cree_par = auth.uid() or public.acces_appli('problemes')))
  with check (owner_id = public.mon_etablissement());
drop policy if exists aide_sig_supprimer on public.aide_signalements;
create policy aide_sig_supprimer on public.aide_signalements for delete to authenticated
  using (owner_id = public.mon_etablissement() and public.est_admin());

-- Seuls le statut, la note et l'état de l'e-mail changent après coup ; la date de règlement se met toute seule
create or replace function public.aide_sig_maj() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.id := old.id; new.owner_id := old.owner_id; new.cree_le := old.cree_le; new.cree_par := old.cree_par;
    new.question := old.question; new.auteur := old.auteur; new.details := old.details;
    if not public.acces_appli('problemes') then   -- l'auteur peut seulement noter l'envoi de l'e-mail
      new.statut := old.statut; new.note_admin := old.note_admin; new.resume := old.resume; new.cause := old.cause; new.solution := old.solution;
    end if;
    new.regle_le := case when new.statut = 'regle' then coalesce(old.regle_le, now()) else null end;
  end if;
  return new;
end $$;
drop trigger if exists aide_sig_maj on public.aide_signalements;
create trigger aide_sig_maj before update on public.aide_signalements for each row execute function public.aide_sig_maj();

-- Notification : une alerte Schedule (cloche + téléphone des responsables), même si l'e-mail ne part pas
create or replace function public.aide_sig_alerte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if to_regprocedure('public.alerte(uuid, text, uuid, text, text, text, text)') is not null then
    execute 'select public.alerte($1, ''probleme'', null, $2, $3, ''probleme'', $4)'
      using new.owner_id, left('🛟 Problème signalé' || case when new.appli <> '' then ' · ' || new.appli else '' end, 140),
            left(coalesce(nullif(new.resume, ''), new.question), 300), 'probleme-' || new.id;
  end if;
  return new;
exception when others then return new;   -- une notification ne doit jamais empêcher le signalement
end $$;
drop trigger if exists aide_sig_alerte on public.aide_signalements;
create trigger aide_sig_alerte after insert on public.aide_signalements for each row execute function public.aide_sig_alerte();

-- Qui suis-je pour la page d'aide (crée les réglages au premier passage, avec l'e-mail du compte du gérant)
create or replace function public.aide_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); g aide_reglages; e record;
begin
  if o is null then raise exception 'Compte non relié au Bistrot.'; end if;
  insert into aide_reglages (owner_id, email_admin) values (o, coalesce((select email from auth.users where id = o), ''))
  on conflict (owner_id) do nothing;
  select * into g from aide_reglages where owner_id = o;
  select first_name, last_name into e from employees where id = public.mon_employe_id();
  return json_build_object('niveau', public.mon_niveau(), 'admin', public.est_admin(),
    'ia', public.acces_appli('aide_ia'), 'problemes', public.acces_appli('problemes'),
    'nom', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || left(coalesce(e.last_name, ''), 1)), ''), 'Gérant'),
    'email_admin', g.email_admin, 'envoi_email', g.envoi_email,
    'ouverts', (select count(*) from aide_signalements s where s.owner_id = o and s.statut = 'ouvert' and public.acces_appli('problemes')));
end $$;
revoke all on function public.aide_moi() from public, anon;
grant execute on function public.aide_moi() to authenticated;

select 'Mode d''emploi v1 installé' as resultat;
