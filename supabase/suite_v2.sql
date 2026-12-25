-- =====================================================================
-- Suite vendue v2 (ré-exécutable) : première ouverture. À exécuter après suite_v1.sql.
--  - formulaire de départ : une partie commune (une seule fois), puis une partie par module ouvert ; chaque réponse va dans les réglages du module ;
--  - mini-tuto : une fois par personne et par module, retenu dans la base (donc sur tous ses appareils) ;
--  - réglages de départ neutres : plus de nom ni d'adresse du Bistrot chez un nouveau client.
-- =====================================================================
do $$ begin if to_regprocedure('public.suite_client(uuid)') is null then raise exception 'Exécuter d''abord suite_v1.sql.'; end if; end $$;

alter table public.carte_reglages alter column titre set default 'Notre restaurant', alter column sous_titre set default '', alter column adresse set default '';
alter table public.macom_reglages alter column nom_commerce set default 'Notre restaurant', alter column type_commerce set default 'Restaurant', alter column ville set default '';
-- Messages des fonctions reprises du Bistrot
do $$ declare r record; d text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f'
      and (p.prosrc like '%équipe du Bistrot%' or p.prosrc like '%relié au Bistrot%' or p.prosrc like '%accès à Brigade.%') loop
    d := pg_get_functiondef(r.oid);
    execute replace(replace(replace(d, 'équipe du Bistrot', 'équipe du restaurant'), 'relié au Bistrot', 'relié à un restaurant'), 'accès à Brigade.', 'accès à Achats & Marges.');
  end loop;
end $$;

create table if not exists public.suite_demarrages (
  owner_id uuid not null references auth.users(id) on delete cascade,
  module text not null check (module in ('commun', 'schedule', 'hygiene', 'brigade', 'carte', 'macom')),
  reponses jsonb not null default '{}'::jsonb check (jsonb_typeof(reponses) = 'object' and pg_column_size(reponses) < 20000),
  fait_le timestamptz not null default now(),
  primary key (owner_id, module)
);
create table if not exists public.suite_tutos (
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null check (module ~ '^[a-z]{3,20}$'),
  vu_le timestamptz not null default now(),
  primary key (user_id, module)
);
alter table public.suite_demarrages enable row level security;
alter table public.suite_tutos enable row level security;
revoke all on public.suite_demarrages, public.suite_tutos from anon, authenticated;

-- Ce qu'il reste à remplir (gérant et administrateurs) et les tutos déjà vus par la personne
create or replace function public.suite_accueil() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); r text[] := '{}';
begin
  if o is null then return json_build_object('a_faire', '[]'::json, 'tutos', '[]'::json); end if;
  if public.est_admin() and public.suite_client(o) then
    select coalesce(array_agg(m order by n), '{}') into r from unnest(array['commun', 'schedule', 'hygiene', 'brigade', 'carte', 'macom']) with ordinality x(m, n)
      where not exists (select 1 from suite_demarrages d where d.owner_id = o and d.module = m)
        and (m = 'commun' or public.module_ok(o, m) or (m = 'brigade' and public.module_ok(o, 'documents')));
    if r = array['commun'] and not exists (select 1 from suite_modules s where s.code <> 'iaplus' and public.module_ok(o, s.code)) then r := '{}'; end if;   -- plus aucun module ouvert
  end if;
  return json_build_object('a_faire', to_json(r), 'niveau', public.mon_niveau(),
    'ouverts', coalesce((select json_agg(s.code order by s.ordre) from suite_modules s where s.code <> 'iaplus' and (public.module_ok(o, s.code) or (s.code = 'documents' and public.module_ok(o, 'brigade')))), '[]'::json), 'tutos', coalesce((select json_agg(module) from suite_tutos where user_id = auth.uid()), '[]'::json));
end $$;

create or replace function public.suite_tuto_vu(p_module text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.mon_etablissement() is null then raise exception 'Connecte-toi d''abord.'; end if;
  if p_module not in ('schedule', 'equipe', 'hygiene', 'brigade', 'documents', 'carte', 'macom') then raise exception 'Module inconnu.'; end if;
  insert into suite_tutos (user_id, module) values (auth.uid(), p_module) on conflict do nothing;
end $$;

-- Ce qui est déjà connu, pour ne jamais le redemander
create or replace function public.suite_demarrage_lire() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  return json_build_object(
    'a_faire', public.suite_accueil()->'a_faire',
    'identite', coalesce((select json_build_object('enseigne', p.enseigne, 'raison_sociale', p.raison_sociale, 'siret', p.siret, 'adresse', p.adresse, 'code_postal_ville', p.code_postal_ville, 'telephone', p.telephone)
      from caisse_parametres p where p.owner_id = o and trim(coalesce(p.enseigne, '')) <> '' and exists (select 1 from suite_demarrages d where d.owner_id = o and d.module = 'commun')),
      (select json_build_object('enseigne', nom) from etablissements where owner_id = o)),
    'marges', (select data from brigade_docs where owner_id = o and col = 'data/users/' || o || '/reglages' and id = 'marges'),
    'reponses', coalesce((select json_object_agg(module, reponses) from suite_demarrages where owner_id = o), '{}'::json));
end $$;

create or replace function public.suite_demarrage_enregistrer(p_module text, p jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); c jsonb; x jsonb; i int := 0; n int; v_nom text; v_ville text; k text; cp caisse_parametres;
  t constant jsonb := '{"frigo":[0,3],"bar":[0,6],"congelateur":[-25,-18]}';
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  if not public.suite_client(o) then raise exception 'Le formulaire de départ sert aux restaurants clients.'; end if;
  p := coalesce(p, '{}'::jsonb);
  if jsonb_typeof(p) <> 'object' then raise exception 'Réponses illisibles.'; end if;
  if p_module not in ('commun', 'schedule', 'hygiene', 'brigade', 'carte', 'macom') then raise exception 'Module inconnu.'; end if;
  if p_module <> 'commun' and not (public.module_ok(o, p_module) or (p_module = 'brigade' and public.module_ok(o, 'documents'))) then raise exception 'ABONNEMENT: Ce module n''est pas dans ton abonnement (Réglages › Mes modules).'; end if;
  perform pg_advisory_xact_lock(hashtext('suite_demarrage' || o::text));

  if p_module = 'commun' then
    v_ville := left(trim(coalesce(p->>'ville', '')), 45);
    if coalesce(p->>'code_postal', '') !~ '^(\d{5})?$' then raise exception 'Le code postal a 5 chiffres.'; end if;
    perform public.suite_identite(p || jsonb_build_object('code_postal_ville', trim(coalesce(p->>'code_postal', '') || ' ' || v_ville)));
    v_nom := left(trim(p->>'enseigne'), 60);
    update etablissements set nom = v_nom where owner_id = o;
    insert into reglages (owner_id, nom_etablissement) values (o, v_nom) on conflict (owner_id) do update set nom_etablissement = excluded.nom_etablissement;
    insert into employeur (owner_id, raison_sociale, siret, adresse) values (o, left(trim(coalesce(p->>'raison_sociale', '')), 120), regexp_replace(coalesce(p->>'siret', ''), '\s', '', 'g'),
        left(trim(concat_ws(', ', nullif(trim(p->>'adresse'), ''), nullif(trim(coalesce(p->>'code_postal', '') || ' ' || v_ville), ''))), 200))
      on conflict (owner_id) do update set raison_sociale = coalesce(nullif(employeur.raison_sociale, ''), excluded.raison_sociale), siret = coalesce(nullif(employeur.siret, ''), excluded.siret), adresse = coalesce(nullif(employeur.adresse, ''), excluded.adresse);
    p := jsonb_build_object('type', left(trim(coalesce(p->>'type', '')), 60), 'ville', v_ville, 'code_postal', coalesce(p->>'code_postal', ''));

  elsif p_module = 'schedule' then
    for i in 1..7 loop
      continue when not coalesce(p->'horaires', '{}') ? i::text;
      insert into horaires_restaurant (owner_id, jour_semaine, horaires) values (o, i, left(trim(p->'horaires'->>i::text), 80))
        on conflict (owner_id, jour_semaine) do update set horaires = excluded.horaires, updated_at = now();
    end loop;
    insert into employeur (owner_id, code_ape, sante_travail) values (o, left(regexp_replace(upper(coalesce(p->>'code_ape', '')), '[^0-9A-Z.]', '', 'g'), 6), left(trim(coalesce(p->>'sante_travail', '')), 160))
      on conflict (owner_id) do update set code_ape = coalesce(nullif(excluded.code_ape, ''), employeur.code_ape), sante_travail = coalesce(nullif(excluded.sante_travail, ''), employeur.sante_travail), updated_at = now();
    p := '{}';

  elsif p_module = 'hygiene' then
    if jsonb_typeof(p->'equipements') = 'array' and jsonb_array_length(p->'equipements') > 0 then
      if jsonb_array_length(p->'equipements') > 30 then raise exception 'Trente appareils au plus.'; end if;
      -- Les frigos de départ sont remplacés tant qu'aucune température n'a été notée ; ensuite on ajoute seulement
      if not exists (select 1 from hyg_releves where owner_id = o) then delete from hyg_equipements where owner_id = o; end if;
      select coalesce(max(ordre), 0) into n from hyg_equipements where owner_id = o;
      for x in select * from jsonb_array_elements(p->'equipements') loop
        v_nom := left(trim(coalesce(x->>'nom', '')), 80); continue when v_nom = '';
        if not t ? coalesce(x->>'type', '') then raise exception 'Type d''appareil inconnu.'; end if;
        n := n + 1;
        insert into hyg_equipements (owner_id, nom, min_c, max_c, ordre) select o, v_nom, (t->(x->>'type')->>0)::numeric, (t->(x->>'type')->>1)::numeric, n
          where not exists (select 1 from hyg_equipements e where e.owner_id = o and lower(e.nom) = lower(v_nom));
      end loop;
    end if;
    perform public.hyg_moi();        -- plan de nettoyage de départ
    c := '{}';
    foreach k in array array['resp', 'couverts', 'declaration', 'degraissant', 'desinfectant', 'nuis_presta', 'huiles', 'biodechets', 'ddpp', 'assurance'] loop
      if coalesce(trim(p->>k), '') <> '' then c := c || jsonb_build_object(k, left(trim(p->>k), 200)); end if;
    end loop;
    if jsonb_typeof(p->'fait') = 'array' then c := c || jsonb_build_object('fait', (select coalesce(jsonb_agg(v), '[]') from (select v from jsonb_array_elements_text(p->'fait') v where v ~ '^[a-z]{2,12}$' limit 30) q)); end if;
    insert into hyg_pms (owner_id, contenu) values (o, c) on conflict (owner_id) do update set contenu = hyg_pms.contenu || excluded.contenu;
    p := '{}';

  elsif p_module = 'brigade' then
    c := '{}';
    foreach k in array array['cuisine', 'bar', 'vin'] loop
      continue when coalesce(p->'marges'->>k, '') = '';
      if p->'marges'->>k !~ '^\d{2}$' or (p->'marges'->>k)::int not between 30 and 95 then raise exception 'La marge visée se situe entre 30 et 95 %%.'; end if;
      c := c || jsonb_build_object(k, (p->'marges'->>k)::int);
    end loop;
    if c <> '{}' and public.module_ok(o, 'brigade') then
      insert into brigade_docs (owner_id, col, id, data) values (o, 'data/users/' || o || '/reglages', 'marges', c) on conflict (owner_id, col, id) do update set data = excluded.data, maj_le = now();
    end if;
    if jsonb_typeof(p->'fournisseurs') = 'array' then
      if jsonb_array_length(p->'fournisseurs') > 40 then raise exception 'Quarante fournisseurs au plus ici ; les autres s''ajoutent dans Documents.'; end if;
      for x in select * from jsonb_array_elements(p->'fournisseurs') loop
        continue when trim(coalesce(x->>'nom', '')) = '' or exists (select 1 from brigade_docs b where b.owner_id = o and b.col = 'fournisseurs' and lower(trim(b.data->>'nom')) = lower(trim(x->>'nom')));
        perform public.ged_fournisseur_enregistrer('', x);
      end loop;
    end if;
    p := '{}';

  else
    select * into cp from caisse_parametres where owner_id = o;
    select reponses into c from suite_demarrages where owner_id = o and module = 'commun'; c := coalesce(c, '{}');
    select e.nom into v_nom from etablissements e where e.owner_id = o; v_nom := left(coalesce(nullif(trim(cp.enseigne), ''), v_nom), 60);
    if p_module = 'carte' then
      perform public.carte_moi();
      update carte_reglages set titre = v_nom, sous_titre = left(trim(coalesce(p->>'sous_titre', c->>'type', '')), 80), adresse = left(trim(concat_ws(', ', nullif(trim(cp.adresse), ''), nullif(trim(cp.code_postal_ville), ''))), 120),
        mention_viandes = coalesce(nullif(left(trim(p->>'viandes'), 300), ''), mention_viandes), mention_libre = coalesce(nullif(left(trim(p->>'mention'), 400), ''), mention_libre), suivre_caisse = false, maj_le = now() where owner_id = o;
    else
      perform public.macom_moi();
      foreach k in array array['instagram', 'facebook', 'tiktok', 'google'] loop
        if coalesce(trim(p->>k), '') not like 'https://%' and coalesce(trim(p->>k), '') <> '' then raise exception 'Le lien % doit commencer par https://', initcap(k); end if;
      end loop;
      update macom_reglages set nom_commerce = v_nom, type_commerce = coalesce(nullif(c->>'type', ''), 'Restaurant'), ville = coalesce(c->>'ville', ''), ton = coalesce(nullif(left(trim(p->>'ton'), 300), ''), ton),
        a_eviter = coalesce(nullif(left(trim(p->>'a_eviter'), 300), ''), a_eviter), publications_semaine = case when p->>'rythme' ~ '^\d{1,2}$' then least((p->>'rythme')::int, 21) else publications_semaine end,
        lien_instagram = coalesce(nullif(left(trim(p->>'instagram'), 300), ''), lien_instagram), lien_facebook = coalesce(nullif(left(trim(p->>'facebook'), 300), ''), lien_facebook), lien_tiktok = coalesce(nullif(left(trim(p->>'tiktok'), 300), ''), lien_tiktok), lien_google_avis = coalesce(nullif(left(trim(p->>'google'), 500), ''), lien_google_avis), maj_le = now()
        where owner_id = o;
    end if;
    p := '{}';
  end if;
  insert into suite_demarrages (owner_id, module, reponses) values (o, p_module, p) on conflict (owner_id, module) do update set reponses = excluded.reponses, fait_le = now();
  return public.suite_accueil();
end $$;

-- « Je n'en ai pas besoin » : le module s'ouvre avec ses réglages de départ, on ne redemande plus
create or replace function public.suite_demarrage_passer(p_module text) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.est_admin() or not public.suite_client(o) then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  if p_module = 'commun' then raise exception 'Le nom du restaurant est nécessaire.'; end if;
  insert into suite_demarrages (owner_id, module) values (o, p_module) on conflict do nothing;
  return public.suite_accueil();
end $$;

do $$ declare f text; begin
  foreach f in array array['suite_accueil()', 'suite_tuto_vu(text)', 'suite_demarrage_lire()', 'suite_demarrage_enregistrer(text, jsonb)', 'suite_demarrage_passer(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
select 'Suite v2 installée : formulaire de départ et mini-tutos' as resultat;
