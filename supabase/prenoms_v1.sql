-- =====================================================================
-- Prénom du gérant dans toutes les applis — v1 (ré-exécutable, après acces_v1.sql, macom_v2.sql et hygiene_v1.sql)
-- Le compte du gérant n'est pas une fiche salarié : son prénom est gardé dans son compte (une fois, depuis n'importe quelle appli).
-- Brigade, Ma Com', Hygiène et le tableau de bord disent « Bonjour Yannis » au lieu de « Chef » ou « Gérant »,
-- et le registre d'hygiène note le vrai prénom.
-- =====================================================================

-- Prénom de la personne connectée : sa fiche salarié, sinon le prénom enregistré dans son compte
create or replace function public.prenom_moi() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(trim(e.first_name), '') from employees e where e.id = public.mon_employe_id()),
    (select nullif(trim(u.raw_user_meta_data->>'prenom'), '') from auth.users u where u.id = auth.uid()));
$$;
revoke all on function public.prenom_moi() from public, anon;
grant execute on function public.prenom_moi() to authenticated;

-- Le gérant enregistre son prénom (une seule fois) ; un salarié garde celui de sa fiche Schedule
create or replace function public.prenom_definir(p_prenom text) returns json
language plpgsql security definer set search_path = public as $$
declare p text := trim(coalesce(p_prenom, ''));
begin
  if auth.uid() is null then raise exception 'Connexion nécessaire.'; end if;
  if public.mon_employe_id() is not null then raise exception 'Ton prénom vient de ta fiche dans Schedule.'; end if;
  if char_length(p) not between 1 and 40 or p ~ '[0-9<>@/\\{}"`;:=+*#%&$!?]' then raise exception 'Prénom invalide.'; end if;
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('prenom', p) where id = auth.uid();
  return json_build_object('prenom', p);
end $$;
revoke all on function public.prenom_definir(text) from public, anon;
grant execute on function public.prenom_definir(text) to authenticated;

-- Nom affiché : prénom + nom de la fiche salarié, sinon le prénom du compte, sinon « Gérant »
create or replace function public.nom_affiche_moi() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), '') from employees e where e.id = public.mon_employe_id()),
    public.prenom_moi(), 'Gérant');
$$;
revoke all on function public.nom_affiche_moi() from public, anon;
grant execute on function public.nom_affiche_moi() to authenticated;

-- Hygiène : le registre note le vrai prénom
create or replace function public.hyg_nom_moi() returns text
language sql stable security definer set search_path = public as $$ select public.nom_affiche_moi(); $$;
revoke all on function public.hyg_nom_moi() from public, anon;

-- Brigade (et l'assistant) : même fonction qu'acces_v1.sql, avec le prénom
create or replace function public.brigade_moi() returns json
language plpgsql stable security definer set search_path = public as $$
declare n text := public.mon_niveau();
begin
  if public.mon_etablissement() is null or not (public.acces_appli('brigade') or public.acces_appli('carte')
      or public.acces_appli('macom') or public.acces_appli('aide_ia') or public.acces_appli('verbatim')) then raise exception 'Accès refusé.'; end if;
  return json_build_object('etablissement', public.mon_etablissement(), 'niveau', n, 'brigade', public.acces_appli('brigade'),
    'nom', coalesce(nullif(public.nom_affiche_moi(), 'Gérant'), 'Chef'), 'prenom', public.prenom_moi());
end $$;
revoke all on function public.brigade_moi() from public, anon;
grant execute on function public.brigade_moi() to authenticated;

-- Ma Com' : même fonction que macom_v2.sql (avec la case « Ma Com' » d'acces_v1.sql), avec le prénom
create or replace function public.macom_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); r text;
begin
  if o is null then raise exception 'Ma Com'' est réservée à l''équipe du Bistrot.'; end if;
  if public.acces_appli('macom') then r := 'gestion';
  elsif public.macom_peut_deposer() then r := 'deposant';
  else raise exception 'Pour déposer des photos dans Ma Com'', demande au gérant de t''autoriser.'; end if;
  if r = 'gestion' then insert into macom_reglages (owner_id) values (o) on conflict (owner_id) do nothing; end if;
  return json_build_object('etablissement', o, 'niveau', public.mon_niveau(), 'role', r, 'uid', auth.uid(),
    'nom', public.nom_affiche_moi(), 'prenom', public.prenom_moi());
end $$;
revoke all on function public.macom_moi() from public, anon;
grant execute on function public.macom_moi() to authenticated;
