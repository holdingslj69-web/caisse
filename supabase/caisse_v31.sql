-- =====================================================================
-- Le Bistrot — CAISSE v31 (ré-exécutable, après caisse_v30.sql)
-- Aucune fermeture de caisse (ni fin de service, ni fin de journée) tant qu'une note avec des articles est ouverte.
-- Garde-fou dans la base, quel que soit l'écran : la ligne de fermeture est refusée avant d'être écrite.
-- Les notes vides (table ouverte sans rien dedans) ne bloquent pas.
-- =====================================================================
create or replace function public.caisse_fermeture_notes_ouvertes() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from caisse_commandes c
   where c.owner_id = new.owner_id and c.statut = 'ouverte'
     and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active');
  if n > 0 then
    raise exception 'TABLES: % note(s) encore ouverte(s) : encaisse-les (ou transfère-les) avant de fermer la caisse.', n;
  end if;
  return new;
end $$;
drop trigger if exists caisse_fermeture_notes_ouvertes on public.caisse_fermetures;
create trigger caisse_fermeture_notes_ouvertes before insert on public.caisse_fermetures
  for each row execute function public.caisse_fermeture_notes_ouvertes();
revoke all on function public.caisse_fermeture_notes_ouvertes() from public, anon, authenticated;

select 'Caisse v31 installée : pas de fermeture avec une note ouverte' as resultat;
