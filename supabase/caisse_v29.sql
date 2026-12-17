-- Caisse v29 : ouvrir une note au nom d'un client en scannant sa carte Les Fidèles du Bistrot (QR code)
-- À exécuter après caisse_v28.sql (ré-exécutable).
--
-- Étape 1 du projet « note client par QR code » :
--   · le serveur scanne la carte du client → une note s'ouvre à son nom (sans table, ou sur une table choisie ensuite) ;
--   · s'il a déjà une note ouverte, on la reprend (jamais deux notes ouvertes pour la même carte).
-- Rien ne change dans les données fiscales (tickets, clôtures, journal) : l'encaissement reste celui de la caisse.
-- Étapes suivantes (pas encore faites) : paiement sur le téléphone du client, et « note restée en compte ».
-- 📌 La vente d'alcool à crédit est interdite en débit de boissons : le compte client devra être validé par un juriste avant d'être codé.

create unique index if not exists caisse_une_note_par_client on public.caisse_commandes (owner_id, client_jeton)
  where statut = 'ouverte' and client_jeton is not null;

create or replace function public.caisse_client_ouvrir(p_token text, p_op text, p_qr text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; f jsonb; cid uuid; nom text; reprise boolean := false;
  j text := lower(substring(coalesce(p_qr, '') from '([0-9a-fA-F]{32})'));
begin
  select * into x from caisse_ctx(p_token, p_op);
  if j is null then raise exception 'Ce QR code n''est pas une carte Les Fidèles du Bistrot.'; end if;
  -- Une note est déjà ouverte pour cette carte : on la reprend
  select id into cid from caisse_commandes where owner_id = x.owner and client_jeton = j and statut = 'ouverte';
  if cid is not null then
    reprise := true;
    f := caisse_fidelite_appel(x.owner, 'caisse_fiche', jsonb_build_object('p_qr', j));
  else
    f := caisse_fidelite_appel(x.owner, 'caisse_fiche', jsonb_build_object('p_qr', j));
    if not coalesce((f->>'ok')::boolean, false) then raise exception '%', coalesce(f->>'message', 'Carte inconnue.'); end if;
    nom := left(trim(coalesce(f->>'prenom', 'Client') || ' ' || coalesce(f->>'initiale', '')
      || case when coalesce(f->>'initiale', '') <> '' then '.' else '' end), 30);
    cid := (caisse_commande_ouvrir(p_token, p_op, null, nom, 0)->>'id')::uuid;
    update caisse_commandes set client_jeton = j, client_nom = left(nom, 40), maj_le = now() where id = cid;
  end if;
  return json_build_object('reprise', reprise, 'fiche', f, 'commande', caisse_commande_json(cid));
end $$;

revoke all on function public.caisse_client_ouvrir(text, text, text) from public;
grant execute on function public.caisse_client_ouvrir(text, text, text) to anon, authenticated;

select 'Caisse v29 installée : note ouverte au nom du client en scannant sa carte' as resultat;
