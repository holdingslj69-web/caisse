-- =====================================================================
-- Le Bistrot — ACCUEIL PAR RÔLE ET PASTILLES v1 (ré-exécutable, après acces_v1.sql)
-- accueil_moi() : niveau, poste, accès appli par appli et nombre de choses à faire (pastilles rouges de l'accueil et du menu).
-- Lecture seule, que des nombres (aucun nom de client ni de salarié). Chaque source est facultative :
-- une appli pas encore installée donne simplement 0.
--   hygiene   : frigos sans relevé aujourd'hui + non-conformités à traiter + livraisons à vérifier (responsables)
--   schedule  : demandes des salariés en attente (responsables)
--   site      : demandes de réservation du site à confirmer + commandes de la boutique payées à préparer
--   caisse    : commandes de la boutique prêtes à remettre
--   problemes : problèmes signalés non réglés
-- =====================================================================
create or replace function public.accueil_moi() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  o uuid := public.mon_etablissement(); n text := public.mon_niveau(); poste text; prenom text;
  a jsonb := '{}'; b jsonb := '{}'; x text; k int; k2 int;
  debut timestamptz := ((now() at time zone 'Europe/Paris')::date)::timestamp at time zone 'Europe/Paris';
  jour date := (now() at time zone 'Europe/Paris')::date;
begin
  if o is null or n is null or n = 'aucun' then return null; end if;
  select e.role, e.first_name into poste, prenom from employees e where e.id = public.mon_employe_id();
  foreach x in array array['caisse', 'gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'hygiene', 'documents', 'verbatim', 'site', 'tableau'] loop
    a := a || jsonb_build_object(x, public.acces_appli(x));
  end loop;

  if (a->>'hygiene')::boolean and to_regclass('public.hyg_equipements') is not null then
    execute 'select count(*) from hyg_equipements q where q.owner_id = $1 and q.actif
             and not exists (select 1 from hyg_releves r where r.equipement_id = q.id and r.cree_le >= $2)' into k using o, debut;
    execute 'select count(*) from hyg_non_conformites where owner_id = $1 and statut = ''ouverte''' into k2 using o;
    b := b || jsonb_build_object('hygiene', k + k2);
    if public.peut_gerer() and to_regclass('public.hyg_livraisons') is not null then
      execute 'select count(*) from hyg_livraisons where owner_id = $1 and statut = ''a_verifier''' into k using o;
      b := b || jsonb_build_object('hygiene', (b->>'hygiene')::int + k);
    end if;
  end if;
  if public.peut_gerer() and to_regclass('public.requests') is not null then
    execute 'select count(*) from requests where owner_id = $1 and status = ''attente''' into k using o;
    b := b || jsonb_build_object('schedule', k);
  end if;
  if (a->>'site')::boolean then
    k := 0; k2 := 0;
    if to_regclass('public.caisse_reservations') is not null then
      execute 'select count(*) from caisse_reservations where owner_id = $1 and statut = ''demande'' and jour >= $2' into k using o, jour;
    end if;
    if to_regclass('public.boutique_commandes') is not null then
      execute 'select count(*) from boutique_commandes where owner_id = $1 and statut = ''payee''' into k2 using o;
    end if;
    b := b || jsonb_build_object('site', k + k2);
  end if;
  if (a->>'caisse')::boolean and to_regclass('public.boutique_commandes') is not null then
    execute 'select count(*) from boutique_commandes where owner_id = $1 and statut = ''prete''' into k using o;
    b := b || jsonb_build_object('caisse', k);
  end if;
  if (a->>'problemes')::boolean and to_regclass('public.aide_signalements') is not null then
    execute 'select count(*) from aide_signalements where owner_id = $1 and statut = ''ouvert''' into k using o;
    b := b || jsonb_build_object('problemes', k, 'gestion', k);
  end if;

  return json_build_object('niveau', n, 'poste', coalesce(poste, case when n = 'proprietaire' then 'direction' end), 'prenom', prenom, 'acces', a, 'badges', b);
end $$;
revoke all on function public.accueil_moi() from public, anon;
grant execute on function public.accueil_moi() to authenticated;

select 'Accueil par rôle et pastilles v1 installé' as resultat;
