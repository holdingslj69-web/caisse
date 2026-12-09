-- =====================================================================
-- Caisse du Bistrot — v21 : nouveau fidèle en 20 secondes depuis la caisse (après caisse_v20.sql, ré-exécutable)
-- Le serveur saisit prénom + e-mail, le client coche lui-même « majeur » et « règlement » sur l'écran :
-- la carte est créée dans Les Fidèles du Bistrot (fonction serveur creer-fidele) et ajoutée tout de suite à la note.
-- Données envoyées : uniquement ce que le client a donné pour sa carte (minimisation RGPD).
-- =====================================================================
create or replace function public.caisse_client_creer(p_token text, p_op text, p_commande uuid, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_fidelite; rep extensions.http_response; res jsonb; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_commande is not null then
    select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
    if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  end if;
  select * into l from caisse_fidelite where owner_id = x.owner and actif;
  if l.owner_id is null or l.url = '' or l.cle_api = '' or l.code = '' then
    raise exception 'FIDELITE: La liaison avec l''appli fidélité n''est pas configurée (espace gérant › Réglages).'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '12000');
  begin
    rep := extensions.http(('POST', rtrim(l.url, '/') || '/functions/v1/creer-fidele',
      array[extensions.http_header('apikey', l.cle_api), extensions.http_header('Authorization', 'Bearer ' || l.cle_api)], 'application/json',
      (jsonb_build_object(
        'prenom', left(trim(coalesce(p_donnees->>'prenom', '')), 40), 'nom', left(trim(coalesce(p_donnees->>'nom', '')), 40),
        'email', left(trim(coalesce(p_donnees->>'email', '')), 120), 'telephone', left(trim(coalesce(p_donnees->>'telephone', '')), 20),
        'date_naissance', nullif(p_donnees->>'date_naissance', ''),
        'majeur', coalesce((p_donnees->>'majeur')::boolean, false), 'cgu', coalesce((p_donnees->>'cgu')::boolean, false),
        'consent_sms', coalesce((p_donnees->>'consent_sms')::boolean, false),
        'p_code', l.code))::text)::extensions.http_request);
  exception when others then
    raise exception 'FIDELITE: Appli fidélité injoignable (%).', sqlerrm;
  end;
  begin res := rep.content::jsonb; exception when others then res := jsonb_build_object('message', left(rep.content, 200)); end;
  if rep.status >= 300 or not coalesce((res->>'ok')::boolean, false) then
    raise exception 'FIDELITE: %', coalesce(res->>'message', 'erreur ' || rep.status);
  end if;
  perform caisse_journaliser(x.owner, 'fidele_cree', format('Carte fidélité %s : %s', case when (res->>'deja')::boolean then 'existante ajoutée' else 'créée' end, res->>'prenom'),
    x.employe_nom, x.appareil_nom, '{}'::jsonb);
  if p_commande is null then return json_build_object('message', res->>'message'); end if;
  return (caisse_client_scanner(p_token, p_op, p_commande, res->>'qr')::jsonb || jsonb_build_object('message', res->>'message'))::json;
end $$;
revoke all on function public.caisse_client_creer(text, text, uuid, jsonb) from public;
grant execute on function public.caisse_client_creer(text, text, uuid, jsonb) to anon, authenticated;

select 'Caisse v21 installée : création express des fidèles' as resultat;
