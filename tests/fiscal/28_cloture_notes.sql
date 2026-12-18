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
end $$;
rollback;
select 'CLÔTURE ET NOTES OUVERTES : TOUS LES TESTS OK' as resultat;
