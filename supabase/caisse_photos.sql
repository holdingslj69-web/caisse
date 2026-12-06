-- =====================================================================
-- Caisse : photos des plats (design MARGE+ POS)
-- À exécuter dans Supabase › SQL Editor, après caisse_v10.sql (indépendant des numéros vN).
-- Sans ce script, la caisse fonctionne : les cartes produits affichent le logo de la catégorie.
-- =====================================================================

-- Photo réduite (JPEG ~400 px, en data URL) rangée sur l'article
alter table public.caisse_articles add column if not exists photo text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'caisse_articles_photo_taille') then
    alter table public.caisse_articles add constraint caisse_articles_photo_taille
      check (photo is null or (char_length(photo) <= 300000 and photo ~ '^data:image/(jpeg|png|webp);base64,'));
  end if;
end $$;

-- Toutes les photos de la carte en vente, chargées une fois au démarrage de la caisse : { id_article: data_url }
create or replace function public.caisse_photos(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare a caisse_appareils;
begin
  a := caisse_appareil(p_token);
  if a.id is null then raise exception 'APPAREIL: Cet appareil n''est plus autorisé comme caisse.'; end if;
  return (select coalesce(json_object_agg(x.id, x.photo), '{}'::json)
    from caisse_articles x where x.owner_id = a.owner_id and x.actif and x.photo is not null);
end $$;

-- Changer ou retirer (p_photo vide) la photo d'un article depuis la caisse : droit « Modifier la carte »
create or replace function public.caisse_photo_article(p_token text, p_op text, p_article uuid, p_photo text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_carte_verifier(x.owner, x.employee_id, x.employe_nom, x.appareil_nom);
  update caisse_articles set photo = nullif(p_photo, '') where id = p_article and owner_id = x.owner;
  if not found then raise exception 'Produit introuvable.'; end if;
end $$;

revoke all on function public.caisse_photos(text) from public;
grant execute on function public.caisse_photos(text) to anon, authenticated;
revoke all on function public.caisse_photo_article(text, text, uuid, text) from public;
grant execute on function public.caisse_photo_article(text, text, uuid, text) to anon, authenticated;

select 'Photos des plats installées' as resultat;
