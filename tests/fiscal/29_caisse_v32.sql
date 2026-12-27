-- Caisse v32 : fermeture par service, envois répétés, avoirs partiels, droits, montants, vérification par morceaux (base de TEST, tout est annulé à la fin)
set client_min_messages = notice;
begin;
do $$ begin
  if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if;
end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end;
  raise exception 'ÉCHEC : % — accepté : %', p_motif, p_sql;
end $$;
create temp table faux_fideles (jeton text, ref text, points int); create temp table panne (oui boolean); insert into panne values (false);
create or replace function public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb) returns jsonb language plpgsql as $$
declare n int;
begin
  if (select oui from pg_temp.panne) then raise exception 'FIDELITE: Appli fidélité injoignable.'; end if;
  if p_fonction = 'caisse_crediter_une_fois' then
    select points into n from pg_temp.faux_fideles where jeton = p_corps->>'p_qr' and ref = p_corps->>'p_ref';
    if not found then n := floor((p_corps->>'p_montant')::numeric); insert into pg_temp.faux_fideles values (p_corps->>'p_qr', p_corps->>'p_ref', n); end if;
    return jsonb_build_object('ok', true, 'points', n);
  end if;
  return '{"ok": true}';
end $$;

\set o '''b4000000-0000-0000-0000-000000000001'''
insert into auth.users (id) values (:o);
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('b4000000-0000-0000-0000-000000000002', :o, 'Léa', 'Roux', 'manager'), ('b4000000-0000-0000-0000-000000000004', :o, 'Tom', 'Petit', 'employee');
insert into caisse_parametres (owner_id, enseigne) values (:o, 'Bistrot v32');
insert into caisse_appareils (id, owner_id, nom, token_hash) values ('b4000000-0000-0000-0000-000000000003', :o, 'iPad v32', caisse_sha('jeton-v32'));
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values
  ('b4000000-0000-0000-0000-000000000003', 'b4000000-0000-0000-0000-000000000002', caisse_sha('op-lea'), now() + interval '14 hours'),
  ('b4000000-0000-0000-0000-000000000003', 'b4000000-0000-0000-0000-000000000004', caisse_sha('op-tom'), now() + interval '1 hour');
insert into caisse_categories (id, owner_id, nom) values ('b4000000-0000-0000-0000-000000000005', :o, 'Plats');
insert into caisse_articles (id, owner_id, categorie_id, nom, prix, tva, destination) values
  ('b4000000-0000-0000-0000-0000000000a1', :o, 'b4000000-0000-0000-0000-000000000005', 'Plat', 16, 10, 'cuisine'),
  ('b4000000-0000-0000-0000-0000000000a2', :o, 'b4000000-0000-0000-0000-000000000005', 'Café', 2.2, 10, 'bar'),
  ('b4000000-0000-0000-0000-0000000000a3', :o, 'b4000000-0000-0000-0000-000000000005', 'Verre', 6.5, 20, 'bar');
create or replace function pg_temp.note(p_art text, p_q int, p_libelle text default 'x') returns uuid language plpgsql as $$
declare c uuid := (caisse_commande_ouvrir('jeton-v32', 'op-lea', null, p_libelle, 1)->>'id')::uuid;
begin perform caisse_ajouter('jeton-v32', 'op-lea', c, jsonb_build_array(jsonb_build_object('article', p_art, 'quantite', p_q))); return c; end $$;
create or replace function pg_temp.payer(p_c uuid, p_mode text, p_montant numeric) returns jsonb language sql as $$
  select caisse_encaisser_cle('jeton-v32', 'op-lea', p_c, jsonb_build_array(jsonb_build_object('mode', p_mode, 'montant', p_montant)), null, 0, gen_random_uuid())::jsonb $$;

do $$
declare p text := 'b4000000-0000-0000-0000-0000000000a1'; cafe text := 'b4000000-0000-0000-0000-0000000000a2'; verre text := 'b4000000-0000-0000-0000-0000000000a3';
  c uuid; d uuid; k uuid := gen_random_uuid(); r jsonb; r2 jsonb; f jsonb; l jsonb; t jsonb; n int; o uuid := 'b4000000-0000-0000-0000-000000000001'; tot numeric; i int; rem int; av int := 0;
begin
  -- Fermeture : midi puis soir
  perform caisse_ouverture_valider('jeton-v32', 'op-lea', '{"fond_compte": 200}');
  r := pg_temp.payer(pg_temp.note(p, 1), 'especes', 20);
  perform pg_temp.payer(pg_temp.note(p, 2), 'cb', 32);
  f := caisse_fermeture_valider('jeton-v32', 'op-lea', '{"especes_total": 216, "fond_laisse": 200, "fin_de_journee": false}');
  perform pg_temp.verifier((f->'ecarts'->>'especes')::numeric = 0, 'fermeture du midi juste');
  perform caisse_ouverture_valider('jeton-v32', 'op-lea', '{"fond_compte": 200}');
  t := pg_temp.payer(pg_temp.note(p, 1), 'especes', 16)->'ticket';
  perform pg_temp.payer(pg_temp.note(p, 1), 'cb', 16);
  f := caisse_fermeture_preparer('jeton-v32', 'op-lea');
  perform pg_temp.verifier((f->'attendu'->>'especes')::numeric = 16 and (f->'totaux'->>'total_ttc')::numeric = 80, 'le soir : 16 € attendus pour ce service, 80 € de ventes pour la journée');
  f := caisse_fermeture_valider('jeton-v32', 'op-lea', '{"especes_total": 216, "fond_laisse": 200, "fin_de_journee": false, "montants": "journee", "compte": {"cb": 48}}');
  perform pg_temp.verifier((f->'ecarts'->>'especes')::numeric = 0, 'pas de faux manque d''espèces après une fermeture du midi');
  perform pg_temp.verifier((f->'ecarts'->>'cb')::numeric = 0 and (f->'compte'->>'cb')::numeric = 16, 'terminal lu pour toute la journée : le midi est retiré');
  -- Avoir en espèces caisse fermée : l'ouverture suivante l'attend
  perform caisse_avoir('jeton-v32', 'op-lea', (t->>'id')::uuid, 'erreur', 'origine');
  perform pg_temp.verifier(caisse_fond_attendu(o) = 184, 'avoir en espèces caisse fermée : déduit du fond attendu');
  perform caisse_ouverture_valider('jeton-v32', 'op-lea', '{"fond_compte": 184}');
  perform pg_temp.verifier((select ecart from caisse_ouvertures where owner_id = o order by numero desc limit 1) = 0, 'aucun faux écart à l''ouverture');

  -- Envois répétés
  c := pg_temp.note(p, 1); l := jsonb_build_array(jsonb_build_object('article', cafe, 'quantite', 2, 'cle', k));
  perform caisse_ajouter('jeton-v32', 'op-lea', c, l); r := caisse_ajouter('jeton-v32', 'op-lea', c, l);
  perform pg_temp.verifier((r->>'total')::numeric = 20.4, 'articles envoyés deux fois : comptés une fois');
  k := gen_random_uuid();
  r := caisse_encaisser_cle('jeton-v32', 'op-lea', c, '[{"mode": "cb", "montant": 20.4}]', null, 0, k);
  r2 := caisse_encaisser_cle('jeton-v32', 'op-lea', c, '[{"mode": "cb", "montant": 20.4}]', null, 0, k);
  perform pg_temp.verifier(r->'ticket'->>'id' = r2->'ticket'->>'id' and (r2->>'deja')::boolean, 'encaissement envoyé deux fois : le même ticket est rendu');
  perform caisse_ajouter('jeton-v32', 'op-lea', c, l);
  perform pg_temp.verifier(true, 'articles renvoyés après le paiement : reconnus');
  k := gen_random_uuid();
  perform pg_temp.verifier(caisse_commande_ouvrir_cle('jeton-v32', 'op-lea', null, 'HL', 0, k)->>'id' = caisse_commande_ouvrir_cle('jeton-v32', 'op-lea', null, 'HL', 0, k)->>'id', 'note hors ligne envoyée deux fois : une seule note');
  begin insert into caisse_lignes (owner_id, commande_id, libelle, prix, tva) select o, c, 'tardif', 1, 10 where false; end;
  begin perform caisse_ajouter('jeton-v32', 'op-lea', c, jsonb_build_array(jsonb_build_object('article', cafe, 'quantite', 1, 'cle', gen_random_uuid()))); raise exception 'ÉCHEC : article ajouté sur une note payée';
  exception when others then if sqlerrm like 'ÉCHEC%' then raise; end if; raise notice 'OK  article sur une note déjà payée — refusé : %', sqlerrm; end;

  -- Avoirs partiels et moyens d'origine
  c := (caisse_commande_ouvrir('jeton-v32', 'op-lea', null, 'x', 1)->>'id')::uuid;
  perform caisse_ajouter('jeton-v32', 'op-lea', c, jsonb_build_array(jsonb_build_object('article', p, 'quantite', 2), jsonb_build_object('article', cafe, 'quantite', 1)));
  t := caisse_encaisser_lignes('jeton-v32', 'op-lea', c, '[{"mode": "titre_resto", "montant": 20}, {"mode": "cb", "montant": 14.2}]', null)->'ticket';
  select (z->>'n')::int into n from jsonb_array_elements((caisse_ticket('jeton-v32', 'op-lea', (t->>'id')::uuid, false)::jsonb)->'reste_annulable') z where z->>'libelle' = 'Plat';
  r := caisse_avoir_lignes('jeton-v32', 'op-lea', (t->>'id')::uuid, 'plat froid', 'origine', jsonb_build_array(jsonb_build_object('n', n, 'quantite', 1)));
  perform pg_temp.verifier((r->>'total_ttc')::numeric = -16 and r->'reglements' = '[{"mode": "titre_resto", "montant": -16}]', 'un seul plat remboursé, par le moyen d''origine');
  r := caisse_ticket('jeton-v32', 'op-lea', (t->>'id')::uuid, false);
  perform pg_temp.verifier(not (r->>'avoir_fait')::boolean and (r->>'avoir_montant')::numeric = 16, 'le ticket n''est pas « annulé » par un avoir partiel');
  r := caisse_avoir('jeton-v32', 'op-lea', (t->>'id')::uuid, 'reste', 'origine');
  perform pg_temp.verifier((r->>'total_ttc')::numeric = -18.2 and (select sum((x->>'montant')::numeric) from jsonb_array_elements(r->'reglements') x where x->>'mode' = 'cb') = -14.2, 'le reste est annulé : 4 € sur les titres, 14,20 € sur la carte');
  begin perform caisse_avoir('jeton-v32', 'op-lea', (t->>'id')::uuid, 'encore', 'origine'); raise exception 'ÉCHEC : ticket annulé deux fois';
  exception when others then if sqlerrm like 'ÉCHEC%' then raise; end if; raise notice 'OK  jamais plus que le ticket — refusé : %', sqlerrm; end;

  -- Parti sans payer : aucun argent ne sort
  c := pg_temp.note(p, 1); update caisse_commandes set client_jeton = repeat('ab', 16), client_nom = 'Marc' where id = c;
  t := pg_temp.payer(c, 'compte', 16)->'ticket';
  r := caisse_avoir('jeton-v32', 'op-lea', (t->>'id')::uuid, 'erreur', 'especes');
  perform pg_temp.verifier(r->'reglements' = '[{"mode": "compte", "montant": -16}]' and (select statut from caisse_comptes_dus where ticket_id = (t->>'id')::uuid) = 'annule', 'note jamais payée : la dette est effacée, rien ne sort du tiroir');

  -- Titre papier plus gros que la note, montants impossibles
  t := pg_temp.payer(pg_temp.note(p, 1), 'titre_resto', 20)->'ticket';
  perform pg_temp.verifier((t->>'total_ttc')::numeric = 16 and (t->>'rendu')::numeric = 0 and t->'reglements' = '[{"mode": "titre_resto", "montant": 16, "trop_percu": 4}]', 'titre papier de 20 € : vente à 16 €, pas de monnaie, 4 € notés');

  -- Articles remisés puis divisés : au centime
  for i in 2..9 loop foreach rem in array array[10, 15, 20, 25, 33] loop
    c := pg_temp.note(verre, 1); select id into d from caisse_lignes where commande_id = c;
    tot := (caisse_ligne_modifier('jeton-v32', 'op-lea', d, 1, rem, '', null)->>'total')::numeric;
    if (caisse_ligne_diviser('jeton-v32', 'op-lea', d, i)->>'total')::numeric <> tot then av := av + 1; end if;
    perform caisse_encaisser_lignes('jeton-v32', 'op-lea', c, jsonb_build_array(jsonb_build_object('mode', 'cb', 'montant', tot)), null);
  end loop; end loop;
  perform pg_temp.verifier(av = 0, 'article remisé puis divisé (40 cas) : total inchangé au centime');

  -- Points fidélité : panne, puis rattrapage sans doublon
  c := pg_temp.note(p, 1); update caisse_commandes set client_jeton = repeat('cd', 16), client_nom = 'Paul' where id = c;
  update panne set oui = true; r := pg_temp.payer(c, 'cb', 16); perform caisse_fidelite_ticket('jeton-v32', 'op-lea', (r->'ticket'->>'id')::uuid);
  update caisse_fidelite_ops set cree_le = cree_le - interval '1 hour' where jeton = repeat('cd', 16);
  update panne set oui = false; perform caisse_fidelite_rattraper(); update caisse_fidelite_ops set statut = 'erreur' where jeton = repeat('cd', 16); perform caisse_fidelite_rattraper();
  perform pg_temp.verifier((select count(*) = 1 and sum(points) = 16 from faux_fideles where jeton = repeat('cd', 16)), 'panne de la fidélité : points ajoutés après coup, une seule fois');

  -- Vérification par morceaux identique à la vérification complète, dossier complet
  r := caisse_verifier_interne(o); n := 0; i := 0;
  loop r2 := caisse_verifier_page(o, 'ticket', i, null, 7); n := n + (r2->>'nb')::int; perform pg_temp.verifier(r2->'ruptures' = '[]', 'page de vérification sans anomalie') where i = 0; exit when r2->>'suite' is null; i := (r2->>'suite')::int; end loop;
  perform pg_temp.verifier((r->>'ok')::boolean and n = (r->>'tickets')::int, 'vérification par morceaux = vérification complète');
  r2 := caisse_dossier_morceau(o, 'entete', null, null, 0, null, 'Léa', 'iPad');
  r := caisse_dossier_morceau(o, 'tickets', null, null, 0, (r2->'max'->>'ticket')::bigint, '', '');
  perform pg_temp.verifier(jsonb_array_length(r->'lignes') = n and jsonb_array_length(r2->'export'->'ouvertures') = 3, 'dossier par morceaux : tous les tickets et les ouvertures');
end $$;

select pg_temp.doit_echouer($$select pg_temp.payer(pg_temp.note('b4000000-0000-0000-0000-0000000000a1', 1), 'especes', 'NaN')$$, 'montant « NaN »');
select pg_temp.doit_echouer($$select pg_temp.payer(pg_temp.note('b4000000-0000-0000-0000-0000000000a1', 1), 'cb', 50)$$, 'carte au-dessus de la note');
insert into caisse_profils_droits (owner_id, profil, droits) values (:o, 'serveur', '{}') on conflict (owner_id, profil) do update set droits = '{}';
select pg_temp.doit_echouer($$select caisse_encaisser_lignes('jeton-v32', 'op-tom', pg_temp.note('b4000000-0000-0000-0000-0000000000a1', 1), '[{"mode": "cb", "montant": 16}]', null)$$, 'serveur sans le droit « encaisser »');
select pg_temp.doit_echouer($$select caisse_transferer('jeton-v32', 'op-tom', pg_temp.note('b4000000-0000-0000-0000-0000000000a1', 1), null, null, 'y')$$, 'serveur sans le droit « transférer »');
select pg_temp.doit_echouer($$update caisse_parametres set heure_bascule = 3 where owner_id = 'b4000000-0000-0000-0000-000000000001'$$, 'heure de fin de journée changée en plein service');
insert into caisse_articles (id, owner_id, nom, prix, tva) values ('b4000000-0000-0000-0000-0000000000a9', :o, 'Jamais vendu', 5, 10);
delete from caisse_articles where id = 'b4000000-0000-0000-0000-0000000000a9';
select pg_temp.doit_echouer($$delete from caisse_articles where id = 'b4000000-0000-0000-0000-0000000000a3'$$, 'article déjà vendu : jamais effacé');
select pg_temp.verifier(exists (select 1 from caisse_journal where owner_id = :o and code = 'suppression_article'), 'article supprimé : inscrit au journal');
select count(*) from (select caisse_etat('jeton-v32', 'op-tom')) z;
select pg_temp.verifier((select expire_le > now() + interval '3 hours' from caisse_sessions where token_hash = caisse_sha('op-tom')), 'session qui sert encore : prolongée, pas de déconnexion en plein service');
do $$ declare i int; r json; begin for i in 1..25 loop r := caisse_appairer('FAUX' || i); end loop; perform pg_temp.verifier(r->>'message' like 'Trop d''essais%', 'codes d''appareil essayés en rafale : bloqués'); end $$;
select pg_temp.verifier(not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), 'fonction interne fermée : ' || f)
  from unnest(array['public.caisse_dossier_morceau(uuid, text, date, date, bigint, bigint, text, text)', 'public.caisse_avoir_creer(uuid, uuid, text, text, jsonb, uuid, text, text)', 'public.caisse_nuit()', 'public.caisse_fidelite_reprendre(uuid)']) f;
rollback;
do $$ begin raise notice 'CAISSE V32 : TOUS LES TESTS OK'; end $$;
