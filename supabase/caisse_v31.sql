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

-- ---------------------------------------------------------------------
-- Suites : seul l'envoi « Direct » (suite 0) part tout de suite en préparation.
-- La suite 1 attend d'être réclamée, comme les suivantes (bouton « Réclamer la suite 1 », puis 2, 3…).
-- (Avant : la suite 1 partait en même temps que le direct.)
-- ---------------------------------------------------------------------
create or replace function public.caisse_envoyer(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; ids uuid[]; maintenant timestamptz := now();
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select array_agg(id) into ids from caisse_lignes where commande_id = c.id and statut = 'active' and envoye_le is null;
  update caisse_lignes set envoye_le = maintenant,
    reclame_le = case when suite = 0 then maintenant else reclame_le end   -- direct : tout de suite ; suites 1, 2… : à réclamer
  where id = any(coalesce(ids, '{}'));
  update caisse_commandes set maj_le = now() where id = c.id;
  return json_build_object('bons', caisse_bons(coalesce(ids, '{}')), 'table', coalesce((select nom from caisse_tables where id = c.table_id), c.libelle),
    'couverts', c.couverts, 'serveur', x.employe_nom, 'heure', maintenant, 'commande', caisse_commande_json(c.id));
end $$;

select 'Caisse v31 : suites à réclamer dès la suite 1' as resultat;
