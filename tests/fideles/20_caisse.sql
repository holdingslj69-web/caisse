-- La vraie caisse encaisse, les points tombent dans la base commune, sans internet. Base de TEST uniquement.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
\set ga '''a0000000-0000-0000-0000-000000000001'''
reset role; select je(null);
-- toute sortie vers internet est interdite pendant ce test
create or replace function extensions.http(r extensions.http_request) returns extensions.http_response language plpgsql as $$ begin raise exception 'APPEL INTERNET : %', r.uri; end $$;
insert into caisse_appareils (id, owner_id, nom, token_hash) values ('66666666-6666-6666-6666-666666666666', :ga, 'iPad', caisse_sha('ipad'));
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) select '66666666-6666-6666-6666-666666666666', id, caisse_sha('op'), now() + interval '3 hours' from employees where first_name = 'Sam';
update employees set access_level = 'manager' where first_name = 'Sam';
create temp table e as select fid.pont(:ga, 'creer_carte', '{"prenom":"Dina","nom":"Roux","email":"dina@exemple.fr","telephone":"0600000001","majeur":true,"cgu":true}')->>'qr' q;
select v((caisse_fidelite_appel(:ga, 'caisse_ping', '{}')->>'ok')::boolean, 'liaison directe : la caisse voit le programme');
select v(jsonb_array_length(caisse_fidelite_appel(:ga, 'caisse_chercher', '{"p_texte":"roux"}')) = 1, 'recherche d''un fidèle par son nom');
select v(caisse_fidelite_appel(:ga, 'caisse_fiche', jsonb_build_object('p_qr', 'https://x/' || q))->>'prenom' = 'Dina', 'fiche lue en scannant la carte') from e;
select v((caisse_fidelite_appel(:ga, 'caisse_crediter_une_fois', jsonb_build_object('p_qr', q, 'p_montant', 25, 'p_ref', 'ticket n°1'))->>'points')::int = 25, 'points du ticket') from e;
select v((caisse_fidelite_appel(:ga, 'caisse_crediter_une_fois', jsonb_build_object('p_qr', q, 'p_montant', 25, 'p_ref', 'ticket n°1'))->>'deja')::boolean, 'même ticket renvoyé : pas de second crédit') from e;
select caisse_fidelite_appel(:ga, 'caisse_debiter', jsonb_build_object('p_qr', q, 'p_points', 5, 'p_ref', 'avoir n°2')) from e;
select v((select sum(points) from fid_mouvements_points m join fid_clients c on c.id = m.client_id where prenom = 'Dina') = 20, 'avoir : points retirés');
-- une carte d'un autre restaurant
select v((caisse_fidelite_appel('b0000000-0000-0000-0000-000000000001', 'caisse_fiche', jsonb_build_object('p_qr', q))->>'ok')::boolean = false, 'la caisse de B ne reconnaît pas la carte de A') from e;
-- création depuis l'écran de la caisse
set role anon; select v((caisse_client_creer('ipad', 'op', null, '{"prenom":"Eva","email":"eva@exemple.fr","majeur":true,"cgu":true}')::jsonb) @> '{"email":"eva@exemple.fr","etab":"bistrot"}', 'nouveau fidèle créé depuis la caisse, e-mail à envoyer'); reset role;
-- QR imprimé sur la note
select caisse_fidelite_appel(:ga, 'caisse_bon_creer', jsonb_build_object('p_hash', encode(extensions.digest('0123456789abcdef0123', 'sha256'), 'hex'), 'p_montant', 30, 'p_ref', 'ticket n°3', 'p_jours', 7));
set role anon;
select v(fid_bon('0123456789abcdef0123')->>'montant' = '30.00' and fid_bon('ffffffffffffffffffff')->>'etat' = 'inconnu', 'QR de la note reconnu, code inventé refusé');
select v(fid_bon('0123456789abcdef0123', '{"prenom":"Fred","email":"fred@exemple.fr"}')->>'ok' = 'false' and fid_bon('0123456789abcdef0123')->>'etat' = 'ok', 'sans accord : rien n''est créé, le QR reste valable');
select v((fid_bon('0123456789abcdef0123', '{"prenom":"Fred","email":"fred@exemple.fr","majeur":true,"cgu":true}')->>'points')::int = 30, 'points du repas crédités');
select v(fid_bon('0123456789abcdef0123')->>'etat' = 'utilise', 'une seule fois');
reset role;
select caisse_fidelite_appel(:ga, 'caisse_bon_annuler', jsonb_build_object('p_hash', encode(extensions.digest('0123456789abcdef0123', 'sha256'), 'hex'), 'p_ref', 'avoir n°4'));
select v((select sum(points) from fid_mouvements_points m join fid_clients c on c.id = m.client_id where prenom = 'Fred') = 0, 'avoir sur ce ticket : points repris');
-- une erreur ne laisse pas la porte ouverte
do $$ begin begin perform caisse_fidelite_appel('a0000000-0000-0000-0000-000000000001', 'caisse_crediter', '{"p_qr":"inconnu","p_montant":5}'); exception when others then null; end;
  perform v(coalesce(current_setting('fid.pont', true), '') = '', 'après une erreur, aucun droit ne reste ouvert'); end $$;
-- retour arrière : l'ancienne liaison par internet marche encore
update caisse_fidelite set locale = false where owner_id = :ga;
do $$ begin perform caisse_fidelite_appel('a0000000-0000-0000-0000-000000000001', 'caisse_ping', '{}'); exception when others then perform v(sqlerrm like '%injoignable%', 'retour arrière possible vers l''ancienne liaison'); end $$;
update caisse_fidelite set locale = true where owner_id = :ga;
