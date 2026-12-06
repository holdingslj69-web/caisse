-- =====================================================================
-- Caisse du Bistrot — v12 (à exécuter APRÈS caisse_v9.sql, ré-exécutable ; indépendant de v10 et v11)
-- Ouverture de caisse en début de service, depuis la caisse (droit « Ouvrir et fermer la caisse ») :
--   fond de caisse attendu (laissé à la dernière fermeture) → comptage du tiroir → écart → ouverture n°…
-- La caisse est « ouverte » entre une ouverture et la fermeture suivante. La fermeture reprend le fond compté à l'ouverture.
-- Chaque ouverture est numérotée, ne peut être ni modifiée ni supprimée et figure dans le journal signé.
-- Écran « Aujourd'hui » : état de la caisse, qui est connecté sur quel appareil, chiffres du jour.
-- =====================================================================

create table if not exists public.caisse_ouvertures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  jour date not null,
  cree_le timestamptz not null default now(),
  employe_nom text not null default '',
  appareil_nom text not null default '',
  billets jsonb not null default '{}',     -- comptage par valeur : {"20": 3, "0.5": 4…}
  fond_attendu numeric(12,2) not null default 0,
  fond_compte numeric(12,2) not null default 0,
  ecart numeric(12,2) not null default 0,  -- compté − attendu
  commentaire text not null default '',
  unique (owner_id, numero)
);
alter table public.caisse_ouvertures enable row level security;
revoke all on public.caisse_ouvertures from anon, authenticated;
grant select on public.caisse_ouvertures to authenticated;
drop policy if exists caisse_ouvertures_lecture on public.caisse_ouvertures;
create policy caisse_ouvertures_lecture on public.caisse_ouvertures for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

create or replace function public.caisse_ouvertures_bloquer() returns trigger language plpgsql as $$
begin raise exception 'Une ouverture de caisse ne peut être ni modifiée ni supprimée.'; end $$;
drop trigger if exists caisse_ouvertures_inalterable on public.caisse_ouvertures;
create trigger caisse_ouvertures_inalterable before update or delete on public.caisse_ouvertures
  for each row execute function public.caisse_ouvertures_bloquer();

-- Ouverture en cours : la dernière ouverture, si aucune fermeture n'a eu lieu depuis
create or replace function public.caisse_ouverture_en_cours(p_owner uuid) returns public.caisse_ouvertures
language sql stable security definer set search_path = public as $$
  select o.* from caisse_ouvertures o where o.owner_id = p_owner
    and not exists (select 1 from caisse_fermetures f where f.owner_id = p_owner and f.cree_le >= o.cree_le)
  order by o.numero desc limit 1;
$$;

-- Fond attendu dans le tiroir : celui laissé à la dernière fermeture (null s'il n'y a jamais eu de fermeture)
create or replace function public.caisse_fond_attendu(p_owner uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select fond_laisse from caisse_fermetures where owner_id = p_owner order by numero desc limit 1;
$$;

-- Écran « Aujourd'hui » : visible par toute l'équipe connectée
create or replace function public.caisse_aujourdhui(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; o caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  j := caisse_jour(x.owner, now());
  o := caisse_ouverture_en_cours(x.owner);
  return json_build_object(
    'jour', j,
    'peut_ouvrir', caisse_a_droit(x.owner, x.employee_id, 'fermeture'),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom,
      'appareil_nom', o.appareil_nom, 'fond_compte', o.fond_compte, 'ecart', o.ecart, 'jour', o.jour) end,
    'fond_attendu', caisse_fond_attendu(x.owner),
    'totaux', caisse_totaux(x.owner, j, j),
    'en_cours', (select json_build_object('tables', count(*), 'couverts', coalesce(sum(c.couverts), 0),
        'montant', coalesce(sum((select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l
          where l.commande_id = c.id and l.statut = 'active')), 0))
      from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')),
    -- les sessions durent 14 h : connecté depuis = expiration − 14 h
    'connectes', (select coalesce(json_agg(json_build_object('prenom', trim(e.first_name || ' ' || left(e.last_name, 1)), 'appareil', a.nom,
        'depuis', s.expire_le - interval '14 hours', 'moi', s.employee_id = x.employee_id and a.id = x.appareil_id)
        order by s.expire_le), '[]'::json)
      from caisse_sessions s join caisse_appareils a on a.id = s.appareil_id join employees e on e.id = s.employee_id
      where a.owner_id = x.owner and a.active and s.expire_le > now()));
end $$;

-- Validation de l'ouverture : le serveur recalcule le fond compté et l'écart (on ne fait pas confiance à l'écran)
create or replace function public.caisse_ouverture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; o caisse_ouvertures; n bigint; billets jsonb := '{}'; k text; v numeric; compte numeric := 0; attendu numeric;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas d''ouvrir la caisse.'; end if;
  perform caisse_compteurs_verrou(x.owner);   -- sérialise : deux iPad ne peuvent pas ouvrir en même temps
  o := caisse_ouverture_en_cours(x.owner);
  if o.id is not null then raise exception 'La caisse est déjà ouverte (ouverture n°% par %).', o.numero, o.employe_nom; end if;
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); compte := compte + k::numeric * v; end if;
  end loop;
  if billets = '{}'::jsonb then
    if (p_donnees->>'fond_compte') is null then raise exception 'Compte le tiroir ou saisis le total.'; end if;
    compte := (p_donnees->>'fond_compte')::numeric;
    if compte < 0 or compte > 100000 then raise exception 'Montant du fond incorrect.'; end if;
  end if;
  compte := round(compte, 2);
  attendu := coalesce(caisse_fond_attendu(x.owner), compte);   -- toute première ouverture : pas d'écart
  select coalesce(max(numero), 0) + 1 into n from caisse_ouvertures where owner_id = x.owner;
  insert into caisse_ouvertures (owner_id, numero, jour, employe_nom, appareil_nom, billets, fond_attendu, fond_compte, ecart, commentaire)
  values (x.owner, n, caisse_jour(x.owner, now()), x.employe_nom, x.appareil_nom, billets, attendu, compte, round(compte - attendu, 2),
    left(coalesce(trim(p_donnees->>'commentaire'), ''), 200))
  returning * into o;
  perform caisse_journaliser(x.owner, 'ouverture_caisse',
    format('Ouverture de caisse n°%s : fond compté %s €, attendu %s €, écart %s €', o.numero, o.fond_compte, o.fond_attendu, o.ecart),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ouverture', o.id, 'fond_compte', o.fond_compte, 'ecart', o.ecart));
  return to_json(o);
end $$;

-- La fermeture part du fond compté à l'ouverture (sinon : celui laissé à la dernière fermeture, comme avant)
create or replace function public.caisse_fermeture_preparer(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; derniere caisse_fermetures; o caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  o := caisse_ouverture_en_cours(x.owner);
  return json_build_object(
    'jour', j,
    'totaux', caisse_totaux(x.owner, j, j),
    'fond_initial', coalesce(o.fond_compte, derniere.fond_laisse, 0),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom) end,
    'derniere', case when derniere.id is not null then json_build_object('numero', derniere.numero, 'jour', derniere.jour, 'cree_le', derniere.cree_le) end,
    'deja_aujourdhui', (select count(*) from caisse_fermetures where owner_id = x.owner and jour = j),
    'tables_ouvertes', (select coalesce(json_agg(json_build_object('nom', coalesce(t.nom, c.libelle), 'serveur', coalesce(e.first_name, ''),
        'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
        order by c.ouverte_le), '[]'::json)
      from caisse_commandes c left join caisse_tables t on t.id = c.table_id left join employees e on e.id = c.employee_id
      where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')));
end $$;

-- Le droit « fermeture » couvre désormais l'ouverture et la fermeture
create or replace function public.caisse_catalogue_droits() returns jsonb
language sql immutable as $$
  select '[
    {"cle": "encaisser",      "nom": "Encaisser les notes"},
    {"cle": "transferer",     "nom": "Transférer des articles ou une table"},
    {"cle": "remise",         "nom": "Faire des remises et offrir des articles"},
    {"cle": "annuler_envoye", "nom": "Annuler un article déjà envoyé en cuisine (sans autorisation)"},
    {"cle": "autoriser",      "nom": "Autoriser les annulations des autres (avec son code)"},
    {"cle": "avoir",          "nom": "Annuler un ticket payé (avoir)"},
    {"cle": "tiroir",         "nom": "Ouvrir le tiroir sans vente"},
    {"cle": "rapport_x",      "nom": "Voir le rapport X (chiffres du jour)"},
    {"cle": "fermeture",      "nom": "Ouvrir la caisse (fond de caisse) et la fermer en fin de journée"},
    {"cle": "carte",          "nom": "Modifier la carte et les stocks sur la caisse"},
    {"cle": "profils",        "nom": "Gérer les profils et les droits"}
  ]'::jsonb;
$$;

do $$ declare f text; begin
  foreach f in array array['caisse_ouvertures_bloquer()', 'caisse_ouverture_en_cours(uuid)', 'caisse_fond_attendu(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_aujourdhui(text,text)', 'caisse_ouverture_valider(text,text,jsonb)', 'caisse_fermeture_preparer(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v12 installée : ouverture de caisse et écran Aujourd''hui' as resultat;
