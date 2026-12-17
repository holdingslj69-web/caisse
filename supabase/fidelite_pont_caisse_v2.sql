-- =====================================================================
-- Les Fidèles du Bistrot — PONT AVEC LA CAISSE, v2 : retrouver un client pour une réservation
-- À exécuter dans le projet Supabase « fideles-du-seze » (SQL Editor > Run), après fidelite_pont_caisse.sql. Ré-exécutable.
-- La caisse cherche par prénom, nom ou numéro de téléphone (au moins 3 lettres ou 6 chiffres) ;
-- elle reçoit au plus 8 clients, avec seulement ce qu'il faut pour reconnaître la bonne personne
-- (prénom, nom, 2 derniers chiffres du téléphone, statut) et le jeton de la carte (minimisation RGPD).
-- =====================================================================
create or replace function public.caisse_chercher(p_code text, p_texte text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare t text := lower(trim(coalesce(p_texte, ''))); chiffres text := regexp_replace(coalesce(p_texte, ''), '\D', '', 'g');
begin
  perform pont_caisse_verifier(p_code);
  if char_length(t) < 3 then return '[]'::json; end if;
  return coalesce((select json_agg(json_build_object('jeton', c.qr_token, 'prenom', c.prenom, 'nom', coalesce(c.nom, ''),
      'tel_fin', right(regexp_replace(coalesce(c.telephone, ''), '\D', '', 'g'), 2), 'statut', c.statut) order by c.prenom, c.nom)
    from (select * from clients c
          where (char_length(chiffres) >= 6 and regexp_replace(coalesce(c.telephone, ''), '\D', '', 'g') like '%' || right(chiffres, 9))
             or (char_length(chiffres) < 6 and (lower(c.prenom || ' ' || coalesce(c.nom, '')) like '%' || t || '%'
                                              or lower(coalesce(c.nom, '') || ' ' || c.prenom) like '%' || t || '%'))
          order by c.prenom, c.nom limit 8) c), '[]'::json);
end $$;
