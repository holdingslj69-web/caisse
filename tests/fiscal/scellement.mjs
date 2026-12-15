// Test de bout en bout du scellement ECDSA : vrai code du service (worker/signature-caisse.js), vraie cryptographie,
// base de TEST PostgreSQL (BASE_TEST), D1 imitée par node:sqlite, retour vers « Supabase » par psql.
// Lancement : BASE_TEST=caisse_tests_fiscaux node tests/fiscal/scellement.mjs  (Node 22+, psql accessible)
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { webcrypto as crypto, createPublicKey, createVerify } from "node:crypto";
import worker from "../../worker/signature-caisse.js";

const BASE = process.env.BASE_TEST || "caisse_tests_fiscaux";
let echecs = 0;
const ok = (c, t) => { console.log((c ? "OK  " : "ÉCHEC : ") + "Scellement : " + t); if (!c) echecs++; };
const sql = q => execFileSync("psql", ["-X", "-At", "-v", "ON_ERROR_STOP=1", "-d", BASE, "-c", q], { encoding: "utf8" }).trim();
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";

if (sql("select nom from caisse_environnement") !== "test") { console.log("ÉCHEC : base de TEST obligatoire"); process.exit(1); }

// D1 imitée (prepare / bind / first / run / all / batch)
const lite = new DatabaseSync(":memory:");
const stmt = (q, args = []) => ({
  bind: (...a) => stmt(q, a),
  first: async () => lite.prepare(q).get(...args) ?? null,
  all: async () => ({ results: lite.prepare(q).all(...args) }),
  run: async () => { const r = lite.prepare(q).run(...args); return { meta: { changes: Number(r.changes) } }; },
});
const DB = { prepare: q => stmt(q), batch: async l => Promise.all(l.map(s => s.run())) };
const env = { DB };

// « Supabase » : l'appel de retour du service exécute la vraie fonction dans la base de test
const fetchReel = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/rest/v1/rpc/caisse_sceaux_enregistrer")) {
    const b = JSON.parse(init.body);
    const r = sql(`select caisse_sceaux_enregistrer(${lit(b.p_secret)}, ${lit(JSON.stringify(b.p_sceaux))}::jsonb)`);
    return new Response(r, { status: 200 });
  }
  return fetchReel(url, init);
};
const appel = (chemin, corps, entetes = {}) => worker.fetch(new Request("https://signature.test" + chemin,
  corps === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", ...entetes }, body: JSON.stringify(corps) }), env).then(async r => ({ status: r.status, j: await r.json() }));

// 1. Appairage (une seule fois)
const ap = await appel("/appairer", { supabase_url: "https://essai.supabase.co", cle_anon: "anon" });
ok(ap.status === 200 && /^[0-9a-f]{64}$/.test(ap.j.secret) && ap.j.cle_publique_pem.includes("BEGIN PUBLIC KEY"), "le service crée sa clé et s'appaire");
ok((await appel("/appairer", { supabase_url: "https://autre.supabase.co", cle_anon: "x" })).status === 409, "un second appairage est refusé");
ok(!JSON.stringify(lite.prepare("select * from config").all()).includes(ap.j.secret), "le secret d'appairage n'est gardé par le service que sous forme d'empreinte");
sql(`select caisse_scellement_appairer_test('https://signature.test', ${lit(ap.j.secret)}, ${lit(ap.j.cle_id)}, ${lit(ap.j.cle_publique_pem)})`);
const S = { "x-caisse-secret": ap.j.secret };

// 2. Sans le secret : refus
ok((await appel("/sceller", { lot: [] }, { "x-caisse-secret": "faux" })).status === 403, "sans le secret, le service refuse de signer");

// 3. Scellement de toute la base, lot par lot (comme le fait la base toutes les minutes)
let tours = 0, signes = 0;
for (;;) {
  const lot = JSON.parse(sql("select caisse_sceaux_lot(150)"));
  if (!lot.length || tours++ > 50) break;
  const r = await appel("/sceller", { lot }, S);
  signes += r.j.signes;
  if (!r.j.signes) { console.log(JSON.stringify(r.j).slice(0, 300)); break; }
}
const total = Number(sql("select (select count(*) from caisse_tickets) + (select count(*) from caisse_journal) + (select count(*) from caisse_clotures) + (select count(*) from caisse_archives) + (select count(*) from caisse_exports)"));
ok(Number(sql("select count(*) from caisse_sceaux")) === total && signes === total, `tous les enregistrements sont signés (${total})`);

// 4. Les signatures se vérifient avec la clé publique seule (comme le ferait un contrôleur avec openssl)
const cle = createPublicKey(ap.j.cle_publique_pem);
const lignes = sql("select owner_id || '|' || chaine || '|' || numero || '|' || hash || '|' || signature from caisse_sceaux").split("\n").map(l => l.split("|"));
const valides = lignes.filter(([o, ch, n, h, sig]) => createVerify("SHA256").update(["CAISSE-SCEAU", "v1", o, ch, n, h].join("|")).verify(cle, Buffer.from(sig, "base64")));
ok(valides.length === lignes.length, `toutes les signatures ECDSA (format DER, openssl) sont valides (${valides.length})`);
const [o, ch, n, h, sig] = lignes[0];
ok(!createVerify("SHA256").update(["CAISSE-SCEAU", "v1", o, ch, n, h.replace(/.$/, c => c === "0" ? "1" : "0")].join("|")).verify(cle, Buffer.from(sig, "base64")),
  "une empreinte modifiée d'un seul caractère ne passe plus la vérification");

// 5. Réécrire le passé est impossible : le service refuse de re-signer un numéro avec une autre empreinte
const t = JSON.parse(sql("select row_to_json(x) from (select owner_id, numero, hash, hash_precedent from caisse_tickets where owner_id = '33333333-3333-3333-3333-333333333333' and numero = 2) x"));
const faux = await appel("/sceller", { lot: [{ owner: t.owner_id, chaine: "ticket", numero: 2, hash: "f".repeat(64), hash_precedent: t.hash_precedent }] }, S);
ok(faux.j.signes === 0 && faux.j.refus[0]?.raison === "deja_signe_autrement", "un numéro déjà signé ne peut pas être signé une seconde fois avec une autre empreinte");
const trou = await appel("/sceller", { lot: [{ owner: t.owner_id, chaine: "ticket", numero: 999, hash: "e".repeat(64), hash_precedent: "d".repeat(64) }] }, S);
ok(trou.j.signes === 0 && trou.j.refus[0]?.raison === "attente_precedent", "un numéro n'est pas signé tant que le précédent ne l'est pas");
const ext = await appel("/registre", { owner: t.owner_id, chaine: "ticket", numero: 2 }, S);
ok(ext.j.hash === t.hash, "le registre du service garde sa propre copie de chaque empreinte signée");

// 6. La base vérifie : chaîne intègre pour l'établissement intact
const v = JSON.parse(sql("select caisse_verifier_interne('33333333-3333-3333-3333-333333333333')"));
ok(v.ok && v.resultat === "CHAÎNE INTÈGRE" && v.non_scelles === 0 && v.sceaux > 0, "établissement intact : CHAÎNE INTÈGRE, tout est scellé");

// 7. Nouveaux enregistrements : scellés au tour suivant, dans l'ordre
sql("select caisse_journaliser('33333333-3333-3333-3333-333333333333', 'test', 'Événement après scellement')");
const lot2 = JSON.parse(sql("select caisse_sceaux_lot(150)"));
const r2 = await appel("/sceller", { lot: lot2 }, S);
ok(lot2.length >= 1 && r2.j.signes === lot2.length && Number(sql("select count(*) from caisse_sceaux")) === total + lot2.length, "un nouvel enregistrement est scellé au tour suivant");

if (echecs) { console.log(`=== SCELLEMENT : ${echecs} ÉCHEC(S) ===`); process.exit(1); }
console.log("=== TESTS DU SCELLEMENT PASSÉS ===");
