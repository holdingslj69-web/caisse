-- =====================================================================
-- Caisse du Bistrot — v23 : réglages du ticket client + QR « points de ce repas » (après caisse_v22.sql, ré-exécutable)
--   • Espace gérant › Réglages › Ticket client : message en haut, serveur, table et couverts, QR fidélité.
--   • QR fidélité : un client SANS carte trouve sur sa note un QR propre à ce ticket. Il le scanne, crée sa carte
--     et les points de ce repas lui sont crédités (une seule fois, pendant quelques jours).
--     Le code est tiré au hasard ici ; l'appli fidélité n'en garde que l'empreinte (fidelite : supabase/fideles/points_ticket.sql).
--   • Ticket annulé par un avoir : le QR est annulé (et les points retirés s'il avait déjà servi).
-- Les règles fiscales (inaltérabilité, chaînage, signatures, clôtures) sont inchangées : rien n'est écrit dans les tickets.
-- Toujours facultatif : sans liaison fidélité, ou si l'appli fidélité ne répond pas, la note s'imprime sans QR.
-- =====================================================================

alter table public.caisse_parametres add column if not exists ticket_client jsonb not null default
  '{"message_haut": "", "afficher_serveur": true, "afficher_table": true, "qr_actif": false, "qr_texte": "Pas encore fidèle ? Scannez et gagnez les points de ce repas !", "qr_jours": 7}'::jsonb;

create table if not exists public.caisse_ticket_bons (
  ticket_id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  code text not null unique,
  expire_le timestamptz not null,
  statut text not null default 'ok' check (statut in ('ok', 'annule')),
  message text not null default '',
  cree_le timestamptz not null default now()
);
alter table public.caisse_ticket_bons enable row level security;
revoke all on public.caisse_ticket_bons from anon, authenticated;

-- Réglages du ticket client pour la caisse (chargés au démarrage, à côté de caisse_init)
create or replace function public.caisse_ticket_client(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare a caisse_appareils; tc jsonb;
begin
  a := caisse_appareil(p_token);
  if a.id is null then return null; end if;
  select ticket_client into tc from caisse_parametres where owner_id = a.owner_id;
  return coalesce(tc, '{}'::jsonb) || jsonb_build_object('fidelite_liee',
    exists (select 1 from caisse_fidelite where owner_id = a.owner_id and actif and url <> '' and cle_api <> '' and code <> ''));
end $$;

-- QR « points de ce repas » d'un ticket : renvoie { code, expire_le } ou null (pas de QR sur cette note)
create or replace function public.caisse_bon_fidelite(p_token text, p_op text, p_ticket uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; t caisse_tickets; tc jsonb; b caisse_ticket_bons; code text; jours int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select ticket_client into tc from caisse_parametres where owner_id = x.owner;
  if not coalesce((tc->>'qr_actif')::boolean, false) then return null; end if;
  select * into t from caisse_tickets where id = p_ticket and owner_id = x.owner and type = 'vente' and total_ttc > 0;
  if t.id is null then return null; end if;
  if exists (select 1 from caisse_tickets a where a.ticket_origine = t.id) then return null; end if;          -- ticket annulé
  if exists (select 1 from caisse_fidelite_ops o where o.ticket_id = t.id and o.type = 'credit') then return null; end if;  -- carte déjà scannée
  select * into b from caisse_ticket_bons where ticket_id = t.id;
  if b.ticket_id is not null then                                                            -- duplicata : même QR
    if b.statut = 'ok' and b.expire_le > now() then return json_build_object('code', b.code, 'expire_le', b.expire_le); end if;
    return null;
  end if;
  if t.cree_le < now() - interval '1 day' then return null; end if;
  code := encode(gen_random_bytes(10), 'hex');
  jours := greatest(1, least(30, coalesce((tc->>'qr_jours')::int, 7)));
  begin
    perform caisse_fidelite_appel(x.owner, 'caisse_bon_creer', jsonb_build_object('p_hash', encode(digest(code, 'sha256'), 'hex'),
      'p_montant', t.total_ttc, 'p_ref', 'ticket n°' || t.numero, 'p_jours', jours));
  exception when others then
    return null;  -- appli fidélité absente ou injoignable : la note s'imprime sans QR
  end;
  insert into caisse_ticket_bons (ticket_id, owner_id, code, expire_le) values (t.id, x.owner, code, now() + make_interval(days => jours))
  on conflict (ticket_id) do nothing;
  select * into b from caisse_ticket_bons where ticket_id = t.id;
  return json_build_object('code', b.code, 'expire_le', b.expire_le);
end $$;

-- Avoir : on retire les points gagnés sur le ticket annulé (carte scannée, ou QR du ticket déjà utilisé)
create or replace function public.caisse_fidelite_annuler(p_owner uuid, p_ticket uuid, p_numero_avoir bigint) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare op caisse_fidelite_ops; res jsonb; b caisse_ticket_bons;
begin
  select * into b from caisse_ticket_bons where owner_id = p_owner and ticket_id = p_ticket and statut = 'ok';
  if b.ticket_id is not null then
    begin
      res := caisse_fidelite_appel(p_owner, 'caisse_bon_annuler', jsonb_build_object('p_hash', encode(digest(b.code, 'sha256'), 'hex'), 'p_ref', 'avoir n°' || p_numero_avoir));
      update caisse_ticket_bons set statut = 'annule', message = coalesce(res->>'points', '0') || ' point(s) retiré(s)' where ticket_id = b.ticket_id;
    exception when others then
      update caisse_ticket_bons set statut = 'annule', message = left('Annulation non transmise : ' || regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200) where ticket_id = b.ticket_id;
    end;
  end if;
  select * into op from caisse_fidelite_ops where owner_id = p_owner and ticket_id = p_ticket and type = 'credit' and statut = 'ok' and points > 0 limit 1;
  if op.id is null then return; end if;
  begin
    res := caisse_fidelite_appel(p_owner, 'caisse_debiter', jsonb_build_object('p_qr', op.jeton, 'p_points', op.points, 'p_ref', 'avoir n°' || p_numero_avoir));
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut) values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'ok');
  exception when others then
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut, message)
    values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200));
  end;
end $$;

revoke all on function public.caisse_fidelite_annuler(uuid, uuid, bigint) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['caisse_ticket_client(text)', 'caisse_bon_fidelite(text,text,uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v23 installée : réglages du ticket client et QR fidélité' as resultat;
