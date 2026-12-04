-- =====================================================================
-- Caisse du Bistrot — v4 (à exécuter APRÈS caisse_v3.sql, ré-exécutable)
-- • Diviser un article en parts (ex. un pot partagé entre deux clients)
-- • Addition séparée (provisoire) pour une partie des articles, tracée dans le journal
-- =====================================================================

-- Diviser un article en 2 à 30 parts : le total est conservé au centime près
create or replace function public.caisse_ligne_diviser(p_token text, p_op text, p_ligne uuid, p_parts int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; cible uuid; n int := greatest(2, least(30, coalesce(p_parts, 2)));
  base numeric; reste numeric; lib text; i int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  if l.libelle ~ '\(1/[0-9]+\)$' then raise exception 'Cet article est déjà divisé.'; end if;
  if l.prix < n * 0.01 then raise exception 'Montant trop faible pour être divisé.'; end if;
  cible := caisse_detacher(l.id, 1);                      -- on divise une seule unité
  base := floor(l.prix * 100 / n) / 100;                  -- parts égales arrondies au centime inférieur…
  reste := l.prix - base * n;                             -- …la première part prend les centimes restants
  lib := left(l.libelle, 33) || ' (1/' || n || ')';
  update caisse_lignes set prix = base + reste, libelle = lib where id = cible;
  for i in 2..n loop
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, remise, note, statut,
      employee_id, envoye_le, created_at, suite, options, reclame_le, place)
    select owner_id, commande_id, article_id, lib, base, tva, destination, 1, remise, note, statut,
      employee_id, envoye_le, created_at, suite, options, reclame_le, place
    from caisse_lignes where id = cible;
  end loop;
  perform caisse_journaliser(x.owner, 'division_article', format('%s divisé en %s parts (%s €)', l.libelle, n, l.prix),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', cible, 'commande', l.commande_id, 'parts', n));
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return caisse_commande_json(l.commande_id);
end $$;

-- Addition provisoire d'une partie des articles (document non fiscal, tracé)
create or replace function public.caisse_addition_partielle(p_token text, p_op text, p_commande uuid, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; total numeric := 0; sel jsonb; l caisse_lignes; q int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  for sel in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    select * into l from caisse_lignes where id = (sel->>'id')::uuid and commande_id = c.id and statut = 'active';
    if l.id is null then raise exception 'Article introuvable dans la note.'; end if;
    q := greatest(1, least(l.quantite, coalesce((sel->>'quantite')::int, l.quantite)));
    total := total + round(l.prix * q * (1 - l.remise / 100), 2);
  end loop;
  update caisse_commandes set addition_le = now(), maj_le = now() where id = c.id;
  perform caisse_journaliser(x.owner, 'note_provisoire', format('Addition séparée %s : %s €',
    coalesce('table ' || (select nom from caisse_tables where id = c.table_id), c.libelle), total), x.employe_nom, x.appareil_nom,
    jsonb_build_object('commande', c.id, 'total', total, 'partielle', true));
  return caisse_commande_json(c.id);
end $$;

do $$ declare f text; begin
  foreach f in array array['caisse_ligne_diviser(text,text,uuid,int)', 'caisse_addition_partielle(text,text,uuid,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
