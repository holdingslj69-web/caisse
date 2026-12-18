-- Caisse v31 : pas de fermeture tant qu'une note avec des articles est ouverte (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
begin;
do $$ begin perform caisse_ouverture_valider('jeton-v28', 'op-v28', '{"fond_compte": 100}'); exception when others then null; end $$;
do $$
declare c json; msg text;
begin
  c := caisse_commande_ouvrir('jeton-v28', 'op-v28', 'a8000000-0000-0000-0000-0000000000b1', '', 2);
  perform caisse_ajouter('jeton-v28', 'op-v28', (c->>'id')::uuid, '[{"article":"a8000000-0000-0000-0000-0000000000a1","quantite":1}]'::jsonb);
  begin
    perform caisse_fermeture_valider('jeton-v28', 'op-v28', jsonb_build_object('fin_de_journee', false, 'especes_total', 0));
  exception when others then msg := sqlerrm; end;
  perform pg_temp.verifier(msg like 'TABLES:%', 'fin de service refusée avec une note ouverte');
  msg := null;
  begin
    perform caisse_fermeture_valider('jeton-v28', 'op-v28', jsonb_build_object('fin_de_journee', true, 'especes_total', 0));
  exception when others then msg := sqlerrm; end;
  perform pg_temp.verifier(msg like 'TABLES:%', 'fin de journée refusée avec une note ouverte');
  begin
    insert into caisse_fermetures (owner_id, numero, jour) values ('a8000000-0000-0000-0000-000000000001', 999999, current_date);
    msg := null;
  exception when others then msg := sqlerrm; end;
  perform pg_temp.verifier(msg like 'TABLES:%', 'garde-fou dans la base, même sans passer par l''écran');
  -- Suites : le direct part tout de suite, la suite 1 attend d'être réclamée
  perform caisse_ajouter('jeton-v28', 'op-v28', (c->>'id')::uuid, '[{"article":"a8000000-0000-0000-0000-0000000000a1","quantite":1,"suite":1}]'::jsonb);
  perform caisse_envoyer('jeton-v28', 'op-v28', (c->>'id')::uuid);
  perform pg_temp.verifier((select count(*) from caisse_lignes where commande_id = (c->>'id')::uuid and suite = 1 and envoye_le is not null and reclame_le is null) = 1,
    'suite 1 envoyée mais en attente de réclamation');
  perform pg_temp.verifier((select count(*) from caisse_lignes where commande_id = (c->>'id')::uuid and suite = 0 and reclame_le is not null) >= 1, 'direct : part tout de suite en préparation');
  perform pg_temp.verifier((caisse_suivi('jeton-v28', 'op-v28')->(c->>'id')->'lignes')::text ~ 'attente', 'suivi : la suite 1 apparaît « en attente »');
  perform caisse_reclamer('jeton-v28', 'op-v28', (c->>'id')::uuid, 1);
  perform pg_temp.verifier((caisse_suivi('jeton-v28', 'op-v28')->(c->>'id')->'lignes')::text !~ 'attente'
    and (caisse_suivi('jeton-v28', 'op-v28')->(c->>'id')->>'depuis') is not null, 'suivi : réclamée, elle passe en cuisine (avec l''heure)');
  perform pg_temp.verifier((select count(*) from caisse_lignes where commande_id = (c->>'id')::uuid and suite = 1 and reclame_le is null) = 0, 'Réclamer la suite 1');
end $$;
rollback;
select 'CLÔTURE ET NOTES OUVERTES : TOUS LES TESTS OK' as resultat;
