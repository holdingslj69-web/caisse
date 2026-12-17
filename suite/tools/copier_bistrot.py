"""Copie les données du Bistrot vers le premier établissement de la suite (COPIE, jamais la production).

Sources (lues, jamais modifiées) :
  - l'export fiscal de la caisse (dossier « controle-fiscal-caisse-… » sur le bureau) : catalogue, tickets, clôtures ;
  - les données de l'appli Schedule (6 salariés et la semaine du 23/11/2026, recopiées ci-dessous telles qu'exportées).
Sorties :
  - app/data/bistrot-copie.json  (pilote local de l'appli)
  - supabase/seed/bistrot.sql    (à charger dans un projet Supabase DE TEST)

    python3 tools/copier_bistrot.py ~/Desktop/controle-fiscal-caisse-2026-12-06-au-2026-12-15
"""
import json, sys, uuid, pathlib

RACINE = pathlib.Path(__file__).resolve().parent.parent
NS = uuid.UUID('6f1c3a52-6b8e-4a59-9a3e-7d2b1f0c5e11')
uid = lambda *k: str(uuid.uuid5(NS, '/'.join(map(str, k))))

ORG, ETAB = uid('org', 'bistrot'), uid('etab', 'bistrot')

# Schedule · staff/* (données marquées « exemple » dans Schedule ; codes d'accès et PIN NON copiés)
SALARIES = [
    ('e1', 'Karim B.', 'Cuisine', '#7a1f33', 39, 16.5), ('e2', 'Léa M.', 'Cuisine', '#b5651d', 35, 12.6),
    ('e3', 'Tom R.', 'Salle', '#2d5f8f', 35, 12.4), ('e4', 'Inès D.', 'Salle', '#6b4c9a', 39, 13.2),
    ('e5', 'Hugo P.', 'Bar', '#1f7a7a', 35, 12.8), ('e6', 'Sarah K.', 'Plonge', '#5b6470', 24, 12.2),
]
# Schedule · semaines/2026-11-23 : semaine type (jour 0 = lundi) -> (salarié, début, fin, pause, heure de pause)
SEMAINE_TYPE = [
    (1, 'e1', '10:00', '15:00', 30, '11:00'), (1, 'e1', '18:00', '23:30', 30, '18:30'), (2, 'e1', '10:00', '15:00', 30, '11:00'),
    (2, 'e1', '18:00', '23:30', 30, '18:30'), (3, 'e1', '10:00', '15:00', 30, '11:00'), (3, 'e1', '18:00', '23:30', 30, '18:30'),
    (4, 'e1', '10:00', '15:00', 30, '11:00'), (5, 'e1', '10:00', '15:00', 30, '11:00'), (5, 'e1', '18:00', '23:30', 30, '18:30'),
    (0, 'e2', '09:00', '14:30', 30, '10:30'), (1, 'e2', '10:00', '15:00', 30, '11:00'), (2, 'e2', '18:00', '23:30', 30, '18:30'),
    (3, 'e2', '10:00', '15:00', 30, '11:00'), (3, 'e2', '18:00', '23:30', 30, '18:30'), (4, 'e2', '10:00', '15:00', 30, '11:00'),
    (4, 'e2', '18:00', '23:30', 30, '18:30'), (5, 'e2', '18:00', '23:30', 30, '18:30'),
    (1, 'e3', '10:00', '15:00', 30, '11:00'), (2, 'e3', '10:00', '15:00', 30, '11:00'), (2, 'e3', '18:00', '23:30', 30, '18:30'),
    (3, 'e3', '18:00', '23:30', 30, '18:30'), (4, 'e3', '10:00', '15:00', 30, '11:00'), (4, 'e3', '18:00', '23:30', 30, '18:30'),
    (5, 'e3', '10:00', '15:00', 30, '11:00'), (5, 'e3', '18:00', '23:30', 30, '18:30'),
    (0, 'e4', '08:00', '15:00', 30, '11:00'), (1, 'e4', '10:00', '15:00', 30, '11:00'), (1, 'e4', '18:00', '23:30', 30, '18:30'),
    (2, 'e4', '10:00', '15:00', 30, '11:00'), (3, 'e4', '10:00', '15:00', 30, '11:00'), (3, 'e4', '18:00', '23:30', 30, '18:30'),
    (4, 'e4', '18:00', '23:30', 30, '18:30'), (5, 'e4', '10:00', '15:00', 30, '11:00'), (5, 'e4', '18:00', '23:30', 30, '18:30'),
    (1, 'e5', '17:00', '00:30', 30, '19:00'), (2, 'e5', '17:00', '00:30', 30, '19:00'), (3, 'e5', '17:00', '01:00', 30, '19:00'),
    (4, 'e5', '17:00', '01:30', 30, '19:00'), (5, 'e5', '17:00', '01:30', 30, '19:00'),
    (1, 'e6', '11:00', '15:00', 0, None), (3, 'e6', '18:30', '23:30', 0, None), (4, 'e6', '18:30', '23:30', 0, None),
    (5, 'e6', '11:00', '15:00', 0, None), (5, 'e6', '18:30', '23:30', 0, None),
]
TYPE_ART = {'Vins au verre': 'vin', 'Pots & bouteilles': 'vin', 'Plats': 'plat', 'Entrées': 'plat', 'Desserts': 'plat', 'Fromages': 'plat'}


def main(export_dir):
    exp = json.loads((pathlib.Path(export_dir) / '1-export-complet.json').read_text())
    e = exp['etablissement']
    out = {
        '_source': {'copie_le': exp['genere_le'], 'caisse': exp['logiciel'], 'export_version': exp['version'],
                    'avertissement': 'Copie de travail. Ne pas renvoyer vers la base de production.'},
        'organisation': {'id': ORG, 'raison_sociale': (e['attestation'] or {}).get('utilisateur_raison') or 'Le Bistrot'},
        'etablissement': {'id': ETAB, 'organisation_id': ORG, 'nom': e['enseigne'] or 'Le Bistrot', 'adresse': e['adresse'],
                          'code_postal_ville': e['code_postal_ville'] or 'Lyon', 'siret': e['siret'], 'telephone': e['telephone'],
                          'caisse_certifiee': False, 'reglages': {'heure_bascule': e['heure_bascule'], 'pied_ticket': e['pied_ticket'], 'charges': 1.4}},
        'salaries': [{'id': uid('sal', k), 'ref_schedule': k, 'nom': n, 'poste': p, 'couleur': c, 'contrat_heures': h, 'taux_horaire': t,
                      'actif': True, 'exemple': True} for k, n, p, c, h, t in SALARIES],
        'semaine_type': [{'jour_semaine': j, 'salarie_id': uid('sal', k), 'debut': d, 'fin': f, 'pause_min': p, 'pause_heure': ph}
                         for j, k, d, f, p, ph in SEMAINE_TYPE],
        'articles': [{'id': uid('art', a['id']), 'type': TYPE_ART.get(a['categorie'], 'boisson'), 'nom': a['nom'], 'categorie': a['categorie'],
                      'taux_tva': a['tva'], 'prix_vente_ttc': a['prix'], 'vendu_en_caisse': True, 'actif': a['actif']} for a in exp['catalogue']],
        'caisse_tickets': [{'id': uid('tk', t['id']), 'numero': t['numero'], 'type': t['type'], 'mode': 'test', 'jour': t['jour'],
                            'lignes': [{'libelle': l['libelle'], 'quantite': l['quantite'], 'prix': l['prix'], 'tva': l['tva'], 'remise': l['remise']} for l in t['lignes']],
                            'total_ttc': t['total_ttc'], 'total_ht': t['total_ht'], 'total_tva': t['total_tva'], 'detail_tva': t['detail_tva'],
                            'reglements': t['reglements'], 'couverts': t['couverts'], 'table_nom': t['table_nom'],
                            'cree_le': t['cree_le'], 'hash_precedent': t['hash_precedent'], 'hash': t['hash'], 'importe': True}
                           for t in exp['tickets']],
        'caisse_clotures': [{'id': uid('cl', c['id']), 'numero': c['numero'], 'type': c['type'], 'debut': c['debut'], 'fin': c['fin'],
                             'totaux': c['totaux'], 'cree_le': c['cree_le'], 'mode': 'test', 'importe': True} for c in exp['clotures']],
    }
    (RACINE / 'app' / 'data' / 'bistrot-copie.json').write_text(json.dumps(out, ensure_ascii=False, indent=1))

    q = lambda v: 'null' if v is None else ("'" + str(v).replace("'", "''") + "'")
    sql = ['-- Premier établissement : COPIE des données du Bistrot (générée par tools/copier_bistrot.py).',
           '-- À charger sur un projet Supabase DE TEST uniquement, avec le rôle service (contourne la RLS).',
           '-- Ensuite : rattacher le compte de yannis comme gérant (voir la dernière ligne).', 'begin;',
           f"insert into organisations(id, raison_sociale) values ({q(ORG)}, {q(out['organisation']['raison_sociale'])}) on conflict do nothing;",
           f"insert into etablissements(id, organisation_id, nom, code_postal_ville, reglages) values ({q(ETAB)}, {q(ORG)}, {q(out['etablissement']['nom'])}, 'Lyon', {q(json.dumps(out['etablissement']['reglages'], ensure_ascii=False))}::jsonb) on conflict do nothing;",
           f"select app.modules_par_defaut({q(ETAB)}); select app.permissions_par_defaut({q(ETAB)});",
           f"insert into abonnements(organisation_id, etablissement_id) values ({q(ORG)}, {q(ETAB)});"]
    for s in out['salaries']:
        sql.append(f"insert into salaries(id, organisation_id, etablissement_id, nom, poste, couleur, contrat_heures, taux_horaire, exemple) values ({q(s['id'])}, {q(ORG)}, {q(ETAB)}, {q(s['nom'])}, {q(s['poste'])}, {q(s['couleur'])}, {s['contrat_heures']}, {s['taux_horaire']}, true) on conflict do nothing;")
    for a in out['articles']:
        sql.append(f"insert into articles(id, organisation_id, etablissement_id, type, nom, categorie, taux_tva, prix_vente_ttc, vendu_en_caisse) values ({q(a['id'])}, {q(ORG)}, {q(ETAB)}, {q(a['type'])}, {q(a['nom'])}, {q(a['categorie'])}, {a['taux_tva']}, {a['prix_vente_ttc']}, true) on conflict do nothing;")
    sql.append('-- Les tickets historiques restent dans la caisse actuelle (inaltérables) : ils ne sont PAS réinjectés ici.')
    sql.append(f"-- insert into membres(organisation_id, etablissement_id, utilisateur_id, role) values ({q(ORG)}, {q(ETAB)}, '<id du compte de yannis>', 'gerant');")
    sql.append('commit;')
    (RACINE / 'supabase' / 'seed' / 'bistrot.sql').write_text('\n'.join(sql) + '\n')
    print(f"{len(out['salaries'])} salariés, {len(out['articles'])} articles, {len(out['caisse_tickets'])} tickets, {len(out['caisse_clotures'])} clôtures copiés")


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else str(pathlib.Path.home() / 'Desktop' / 'controle-fiscal-caisse-2026-12-06-au-2026-12-15'))
