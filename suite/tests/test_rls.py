"""Tests d'étanchéité multi-établissements (RLS) et d'inaltérabilité de la caisse.

Lance un PostgreSQL embarqué (paquet `pgserver`), recrée le minimum de Supabase (schéma auth, rôles
anon / authenticated, auth.uid()), applique les migrations, puis prouve pour CHAQUE table qui porte
un etablissement_id qu'un membre d'un établissement ne lit, ne modifie ni n'insère jamais de lignes
d'un autre établissement.

    python3 -m venv .venv && .venv/bin/pip install pgserver psycopg2-binary
    .venv/bin/python tests/test_rls.py
"""
import json, os, sys, tempfile, uuid, unittest, pathlib
import pgserver, psycopg2
from psycopg2 import errors

RACINE = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = sorted((RACINE / 'supabase' / 'migrations').glob('*.sql'))

SHIM = """
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon;
grant usage on schema public to authenticated, anon;
"""

U = {k: str(uuid.uuid4()) for k in ('gerantA', 'salarieA', 'gerantB', 'directeurB', 'intrus')}


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='suite-pg-')
        cls.srv = pgserver.get_server(cls.tmp, cleanup_mode='delete')
        cls.cx = psycopg2.connect(cls.srv.get_uri())
        cls.cx.autocommit = True
        with cls.cx.cursor() as c:
            c.execute(SHIM)
            for f in MIGRATIONS:
                c.execute(f.read_text())
            for u in U.values():
                c.execute('insert into auth.users values (%s)', (u,))
        # Deux comptes créés par le parcours normal (app.creer_compte), comme dans l'appli.
        cls.A = cls.call(U['gerantA'], "select app.creer_compte('SASU Bistrot','Le Bistrot')")
        cls.B = cls.call(U['gerantB'], "select app.creer_compte('Autre SAS','Chez Autre')")
        with cls.cx.cursor() as c:
            for etab, user, role in ((cls.A, U['salarieA'], 'salarie'), (cls.B, U['directeurB'], 'directeur')):
                c.execute("insert into membres(organisation_id, etablissement_id, utilisateur_id, role) "
                          "select organisation_id, id, %s, %s from etablissements where id = %s", (user, role, etab))

    @classmethod
    def tearDownClass(cls):
        cls.cx.close()
        cls.srv.cleanup()

    @classmethod
    def call(cls, user, sql, args=None, fetch='one'):
        """Exécute sql comme l'utilisateur connecté `user` (rôle authenticated), dans une transaction."""
        cx = psycopg2.connect(cls.srv.get_uri())
        try:
            with cx.cursor() as c:
                c.execute('set role authenticated')
                c.execute("select set_config('request.jwt.claim.sub', %s, false)", (user,))
                c.execute(sql, args)
                res = None
                if c.description:
                    res = c.fetchone()[0] if fetch == 'one' else c.fetchall()
            cx.commit()
            return res
        finally:
            cx.close()

    def tables_etab(self):
        with self.cx.cursor() as c:
            c.execute("""select c.table_name from information_schema.columns c
                         join information_schema.tables t using (table_schema, table_name)
                         where c.table_schema='public' and c.column_name='etablissement_id' and t.table_type='BASE TABLE'
                         order by 1""")
            return [r[0] for r in c.fetchall()]

    def ligne_type(self, table, etab):
        """Valeurs d'une ligne valide (colonnes obligatoires sans défaut), FK ignorées en mode réplica."""
        with self.cx.cursor() as c:
            cols = {'etablissement_id': etab}
            c.execute('select organisation_id from etablissements where id=%s', (etab,))
            cols['organisation_id'] = c.fetchone()[0]
            c.execute("""select column_name, data_type, udt_name from information_schema.columns
                         where table_schema='public' and table_name=%s and is_nullable='NO' and column_default is null""", (table,))
            for name, typ, udt in c.fetchall():
                if name in cols:
                    continue
                cols[name] = {'uuid': str(uuid.uuid4()), 'text': 'x', 'integer': 1, 'bigint': 1, 'numeric': 1,
                              'boolean': False, 'date': '2026-12-17', 'jsonb': '{}'}.get(typ, str(uuid.uuid4()) if udt == 'uuid' else 'x')
                if udt == 'role_membre':
                    cols[name] = 'salarie'
            return cols


class TestEtancheite(Base):
    def test_rls_active_partout(self):
        with self.cx.cursor() as c:
            c.execute("""select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity""")
            sans = [r[0] for r in c.fetchall()]
        self.assertEqual(sans, [], f'tables sans RLS : {sans}')

    def test_aucun_droit_anon(self):
        with self.cx.cursor() as c:
            c.execute("""select table_name, privilege_type from information_schema.role_table_grants
                         where grantee='anon' and table_schema='public'""")
            self.assertEqual(c.fetchall(), [])

    def test_aucune_suppression_physique(self):
        with self.cx.cursor() as c:
            c.execute("""select table_name from information_schema.role_table_grants
                         where grantee='authenticated' and table_schema='public' and privilege_type='DELETE'""")
            self.assertEqual(c.fetchall(), [])

    def test_chaque_table_est_etanche(self):
        tables = self.tables_etab()
        self.assertGreater(len(tables), 50)
        # Une ligne par table dans chacun des deux établissements (FK désactivées pour la mise en place).
        with self.cx.cursor() as c:
            c.execute('set session_replication_role = replica')
            for t in tables:
                if t in ('journal_audit',):
                    continue
                for etab in (self.A, self.B):
                    row = self.ligne_type(t, etab)
                    c.execute(f'insert into public.{t} ({", ".join(row)}) values ({", ".join(["%s"] * len(row))})', list(row.values()))
            c.execute('set session_replication_role = origin')
        echecs = []
        for t in tables:
            # 1. le gérant de A ne voit aucune ligne de B, l'intrus (sans établissement) ne voit rien
            vus_b = self.call(U['gerantA'], f'select count(*) from public.{t} where etablissement_id = %s', (self.B,))
            vus_intrus = self.call(U['intrus'], f'select count(*) from public.{t}')
            vus_a = self.call(U['gerantA'], f'select count(*) from public.{t} where etablissement_id = %s', (self.A,))
            if vus_b or vus_intrus:
                echecs.append(f'{t}: lecture croisée (B vu par A={vus_b}, intrus={vus_intrus})')
            if t not in ('abonnements',) and not vus_a:
                echecs.append(f'{t}: le gérant ne voit pas ses propres lignes (test vide)')
            # 2. le gérant de A ne modifie pas les lignes de B
            try:
                n = self.call(U['gerantA'], f'with u as (update public.{t} set etablissement_id = etablissement_id where etablissement_id = %s returning 1) select count(*) from u', (self.B,))
                if n:
                    echecs.append(f'{t}: modification croisée')
            except (errors.InsufficientPrivilege, errors.RaiseException):
                pass
            # 3. le gérant de A n'insère pas chez B
            row = self.ligne_type(t, self.B)
            try:
                self.call(U['gerantA'], f'insert into public.{t} ({", ".join(row)}) values ({", ".join(["%s"] * len(row))})', list(row.values()))
                echecs.append(f'{t}: insertion croisée acceptée')
            except (errors.InsufficientPrivilege, errors.RaiseException, errors.ForeignKeyViolation):
                pass
        self.assertEqual(echecs, [], '\n'.join(echecs))

    def test_salarie_ne_voit_pas_justificatifs_ni_taux(self):
        with self.cx.cursor() as c:
            c.execute("insert into salaries(organisation_id, etablissement_id, nom, taux_horaire) select organisation_id, id, 'Karim B.', 16.5 from etablissements where id=%s", (self.A,))
            c.execute("insert into justificatifs(organisation_id, etablissement_id) select organisation_id, id from etablissements where id=%s", (self.A,))
        self.assertEqual(self.call(U['salarieA'], 'select count(*) from justificatifs'), 0)
        self.assertEqual(self.call(U['salarieA'], 'select count(*) from salaries'), 0)
        self.assertGreater(self.call(U['gerantA'], 'select count(*) from justificatifs'), 0)
        self.assertEqual(self.call(U['salarieA'], 'select count(*) from journal_audit'), 0)

    def test_droits_par_role(self):
        # un salarié ne lit pas les factures ; un directeur ne modifie pas les réglages
        self.assertFalse(self.call(U['salarieA'], "select app.peut(%s,'factures','lire')", (self.A,)))
        self.assertTrue(self.call(U['salarieA'], "select app.peut(%s,'planning','lire')", (self.A,)))
        self.assertFalse(self.call(U['directeurB'], "select app.peut(%s,'reglages','modifier')", (self.B,)))
        self.assertTrue(self.call(U['directeurB'], "select app.peut(%s,'factures','valider')", (self.B,)))
        with self.assertRaises(errors.InsufficientPrivilege):
            self.call(U['salarieA'], "insert into membres(organisation_id, etablissement_id, utilisateur_id, role) values (%s,%s,%s,'gerant')",
                      (str(uuid.uuid4()), self.A, U['salarieA']))

    def test_export_rgpd_limite_a_son_etablissement(self):
        data = self.call(U['gerantA'], 'select app.exporter_etablissement(%s)', (self.A,))
        self.assertIn('salaries', data)
        self.assertTrue(all(r['etablissement_id'] == self.A for rows in data.values() for r in rows))
        with self.assertRaises(errors.RaiseException):
            self.call(U['gerantA'], 'select app.exporter_etablissement(%s)', (self.B,))
        with self.assertRaises(errors.RaiseException):
            self.call(U['salarieA'], 'select app.exporter_etablissement(%s)', (self.A,))


class TestCaisse(Base):
    def test_encaissement_chaine_et_inalterable(self):
        lignes = json.dumps([{'libelle': 'Demi pression', 'quantite': 2, 'prix': 4, 'tva': 20},
                             {'libelle': 'Plat du jour', 'quantite': 1, 'prix': 15.5, 'tva': 10}])
        regl = json.dumps([{'mode': 'cb', 'montant': 23.5}])
        t1 = self.call(U['salarieA'], 'select app.encaisser(%s,%s::jsonb,%s::jsonb,%s,%s)', (self.A, lignes, regl, 'T9', 2))
        t2 = self.call(U['salarieA'], 'select app.encaisser(%s,%s::jsonb,%s::jsonb)', (self.A, lignes, regl))
        rows = self.call(U['gerantA'], 'select numero, mode, total_ttc, hash_precedent, hash from caisse_tickets where etablissement_id=%s order by numero', (self.A,), fetch='all')
        self.assertEqual([r[0] for r in rows], [1, 2])
        self.assertEqual({r[1] for r in rows}, {'test'})           # non certifiée => mode test
        self.assertEqual(float(rows[0][2]), 23.5)
        self.assertEqual(rows[1][3], rows[0][4])                    # chaînage
        self.assertTrue(self.call(U['gerantA'], 'select app.verifier_caisse(%s)', (self.A,))['ok'])
        # ventes et événement émis pour les autres modules
        self.assertEqual(self.call(U['gerantA'], "select count(*) from ventes where ticket_id=%s", (t1,)), 2)
        self.assertEqual(self.call(U['gerantA'], "select count(*) from evenements where type='caisse.vente'"), 2)
        # inaltérable, même pour le propriétaire de la base
        with self.cx.cursor() as c:
            with self.assertRaises(errors.RaiseException):
                c.execute('update caisse_tickets set total_ttc = 0 where id=%s', (t1,))
            with self.assertRaises(errors.RaiseException):
                c.execute('delete from caisse_tickets where id=%s', (t2,))
        # l'autre établissement ne voit rien et ne peut pas encaisser chez A
        self.assertEqual(self.call(U['gerantB'], 'select count(*) from caisse_tickets'), 0)
        with self.assertRaises(errors.RaiseException):
            self.call(U['gerantB'], 'select app.encaisser(%s,%s::jsonb,%s::jsonb)', (self.A, lignes, regl))
        # insertion directe interdite
        with self.assertRaises(errors.InsufficientPrivilege):
            self.call(U['gerantA'], "insert into caisse_tickets(organisation_id, etablissement_id) values (%s,%s)", (str(uuid.uuid4()), self.A))
        # la certification ne se coche pas depuis l'appli
        with self.assertRaises(errors.RaiseException):
            self.call(U['gerantA'], 'update etablissements set caisse_certifiee = true where id=%s', (self.A,))
        # clôture : réservée à qui peut valider
        with self.assertRaises(errors.RaiseException):
            self.call(U['salarieA'], 'select app.cloturer_jour(%s, current_date)', (self.A,))
        self.assertIsNotNone(self.call(U['gerantA'], "select app.cloturer_jour(%s, (select max(jour) from caisse_tickets where etablissement_id=%s))", (self.A, self.A)))


if __name__ == '__main__':
    unittest.main(verbosity=2)
