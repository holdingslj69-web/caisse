-- =====================================================================
-- Les Fidèles du Bistrot — PONT AVEC LA CAISSE, v3 : points jamais perdus, jamais comptés deux fois
-- À exécuter dans le projet Supabase « fideles-du-seze » (SQL Editor > Run), APRÈS fidelite_pont_caisse.sql. Ré-exécutable.
-- La caisse (caisse_v32.sql) renvoie les points d'un ticket tant qu'elle n'a pas reçu de réponse. Cette fonction reconnaît un ticket
-- déjà crédité (même carte, même numéro de ticket) et rend alors le crédit déjà fait, sans en ajouter un second.
-- =====================================================================
create or replace function public.caisse_crediter_une_fois(p_code text, p_qr text, p_montant numeric, p_ref text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare cid uuid; deja int; etiquette text := left('Caisse · ' || coalesce(p_ref, ''), 80);
begin
  perform pont_caisse_verifier(p_code);
  if coalesce(trim(p_ref), '') = '' then raise exception 'Numéro de ticket manquant.'; end if;
  select id into cid from clients where qr_token = pont_caisse_jeton(p_qr);
  if cid is null then raise exception 'Carte inconnue.'; end if;
  perform pg_advisory_xact_lock(hashtext(cid::text || etiquette));   -- deux envois au même instant passent l'un après l'autre
  select points into deja from mouvements_points where client_id = cid and motif = 'achat' and libelle = etiquette order by created_at limit 1;
  if found then
    return json_build_object('ok', true, 'deja', true, 'points', deja, 'solde', (select coalesce(sum(points), 0) from mouvements_points where client_id = cid),
      'statut', (select statut from clients where id = cid));
  end if;
  return caisse_crediter(p_code, p_qr, p_montant, p_ref);
end $$;
revoke all on function public.caisse_crediter_une_fois(text, text, numeric, text) from public;
grant execute on function public.caisse_crediter_une_fois(text, text, numeric, text) to anon, authenticated;

select 'Pont caisse v3 : points rattrapés sans doublon' as resultat;
