-- =====================================================================
-- Caisse du Bistrot — v20 : on ouvre la journée avant de prendre une commande (à exécuter APRÈS caisse_v19.sql, ré-exécutable)
-- • Tant que la journée (ou le service) n'est pas ouvert, aucune table ne peut être ouverte et aucun article ajouté.
--   Le contrôle est fait dans la base : il vaut pour tous les iPad et iPhone.
-- • Une ouverture d'un jour précédent jamais fermée ne compte plus : chaque journée doit être ouverte.
-- • À l'ouverture, les journées précédentes oubliées (pas de fin de journée) sont clôturées automatiquement (Z).
-- • Les tables restées ouvertes peuvent toujours être encaissées, même service fermé.
-- =====================================================================

-- Ouverture en cours : la dernière ouverture de la journée d'exploitation, sans fermeture après elle
create or replace function public.caisse_ouverture_en_cours(p_owner uuid) returns public.caisse_ouvertures
language sql stable security definer set search_path = public as $$
  select o.* from caisse_ouvertures o where o.owner_id = p_owner
    and o.jour = caisse_jour(p_owner, now())
    and not exists (select 1 from caisse_fermetures f where f.owner_id = p_owner and f.cree_le >= o.cree_le)
  order by o.numero desc limit 1;
$$;

create or replace function public.caisse_service_ouvert(p_owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (caisse_ouverture_en_cours(p_owner)).id is not null;
$$;

-- Pas de nouvelle table ni de nouvel article hors service
create or replace function public.caisse_exige_service() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('caisse.sans_controle_service', true), '') = 'on' then return new; end if;   -- scripts de test uniquement
  if not caisse_service_ouvert(new.owner_id) then
    raise exception 'SERVICE: La journée n''est pas ouverte. Un responsable doit d''abord ouvrir la journée (☀️) avant de prendre une commande.';
  end if;
  return new;
end $$;

drop trigger if exists caisse_commandes_exige_service on public.caisse_commandes;
create trigger caisse_commandes_exige_service before insert on public.caisse_commandes
  for each row execute function public.caisse_exige_service();
drop trigger if exists caisse_lignes_exige_service on public.caisse_lignes;
create trigger caisse_lignes_exige_service before insert on public.caisse_lignes
  for each row execute function public.caisse_exige_service();

-- À l'ouverture : clôture automatique (Z) des journées précédentes restées sans fin de journée
create or replace function public.caisse_ouverture_clotures() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform caisse_clotures_auto(new.owner_id, new.jour);
  return new;
end $$;
drop trigger if exists caisse_ouvertures_clotures on public.caisse_ouvertures;
create trigger caisse_ouvertures_clotures before insert on public.caisse_ouvertures
  for each row execute function public.caisse_ouverture_clotures();

do $$ declare f text; begin
  foreach f in array array['caisse_service_ouvert(uuid)', 'caisse_exige_service()', 'caisse_ouverture_clotures()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v20 installée : il faut ouvrir la journée avant de prendre une commande' as resultat;
