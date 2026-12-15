// Caisse du Bistrot — service de signature (Worker Cloudflare « signature-caisse »). GRATUIT (Workers + D1 du plan gratuit).
//
// Rôle : signer chaque enregistrement fiscal de la caisse (tickets, journal, clôtures, archives, exports) avec une clé
// ECDSA P-256 / SHA-256 qui n'existe QUE ici, hors de la base Supabase. Le service tient son propre registre
// (D1 : établissement, chaîne, numéro → empreinte) :
//   - un numéro déjà signé ne peut plus jamais être signé avec une autre empreinte ;
//   - un numéro n'est signé que si le précédent l'a été avec l'empreinte annoncée comme « précédente » (chaînage).
// Personne, même avec tous les droits sur Supabase, ne peut donc réécrire le passé et obtenir de nouvelles signatures.
//
// Installation (tableau de bord Cloudflare, une fois) :
//   1. Stockage et bases de données › D1 › Créer une base « signature-caisse ».
//   2. Workers & Pages › Créer › Worker « signature-caisse » › coller ce fichier › Déployer.
//   3. Worker › Paramètres › Liaisons › Ajouter › Base de données D1 : nom de variable « DB », base « signature-caisse ».
//   4. Dans Supabase › SQL Editor : select caisse_scellement_appairer('<adresse du Worker>', '<adresse Supabase>', '<clé anon>');
// La clé privée est créée par le service lui-même au premier appel : elle n'est jamais montrée ni transmise.
// L'appairage ne se fait qu'une fois (secret partagé avec la base, gardé ici sous forme d'empreinte seulement).

const CHAINES = ["ticket", "journal", "cloture", "archive", "export"];
const json = (corps, status = 200) => new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function sha256(texte) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte))); }

// Signature WebCrypto (r||s, 64 octets) → DER, le format lu par openssl
function versDer(brut) {
  const o = new Uint8Array(brut);
  const entier = x => {
    let i = 0; while (i < x.length - 1 && x[i] === 0) i++;
    let v = x.slice(i); if (v[0] & 0x80) v = Uint8Array.of(0, ...v);
    return Uint8Array.of(0x02, v.length, ...v);
  };
  const r = entier(o.slice(0, 32)), s = entier(o.slice(32));
  return Uint8Array.of(0x30, r.length + s.length, ...r, ...s);
}
const pem = (der, type) => `-----BEGIN ${type}-----\n${b64(der).match(/.{1,64}/g).join("\n")}\n-----END ${type}-----\n`;

async function preparer(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS config (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS cles (cle_id TEXT PRIMARY KEY, prive_jwk TEXT NOT NULL, public_pem TEXT NOT NULL, cree_le TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sceaux (owner TEXT NOT NULL, chaine TEXT NOT NULL, numero INTEGER NOT NULL, hash TEXT NOT NULL, hash_precedent TEXT NOT NULL, signature TEXT NOT NULL, cle_id TEXT NOT NULL, le TEXT NOT NULL, PRIMARY KEY (owner, chaine, numero))"),
  ]);
}
const lireConfig = async (db, cle) => (await db.prepare("SELECT valeur FROM config WHERE cle = ?").bind(cle).first())?.valeur ?? null;

// Clé de signature : créée une seule fois, ici
async function cleActive(db) {
  let k = await db.prepare("SELECT * FROM cles ORDER BY cree_le DESC LIMIT 1").first();
  if (!k) {
    const paire = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = await crypto.subtle.exportKey("spki", paire.publicKey);
    const cle_id = (await sha256(b64(pub))).slice(0, 16);
    await db.prepare("INSERT OR IGNORE INTO cles (cle_id, prive_jwk, public_pem, cree_le) VALUES (?, ?, ?, ?)")
      .bind(cle_id, JSON.stringify(await crypto.subtle.exportKey("jwk", paire.privateKey)), pem(pub, "PUBLIC KEY"), new Date().toISOString()).run();
    k = await db.prepare("SELECT * FROM cles ORDER BY cree_le ASC LIMIT 1").first();
  }
  const prive = await crypto.subtle.importKey("jwk", JSON.parse(k.prive_jwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { cle_id: k.cle_id, pem: k.public_pem, prive };
}

const message = x => ["CAISSE-SCEAU", "v1", x.owner, x.chaine, x.numero, x.hash].join("|");

async function sceller(db, cle, x) {
  const deja = await db.prepare("SELECT * FROM sceaux WHERE owner = ? AND chaine = ? AND numero = ?").bind(x.owner, x.chaine, x.numero).first();
  if (deja) return deja.hash === x.hash ? { ok: true, sceau: deja } : { ok: false, raison: "deja_signe_autrement" };
  if (x.numero === 1) { if (x.hash_precedent !== "") return { ok: false, raison: "chainage" }; }
  else {
    const prec = await db.prepare("SELECT hash FROM sceaux WHERE owner = ? AND chaine = ? AND numero = ?").bind(x.owner, x.chaine, x.numero - 1).first();
    if (!prec) return { ok: false, raison: "attente_precedent" };
    if (prec.hash !== x.hash_precedent) return { ok: false, raison: "chainage" };
  }
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cle.prive, new TextEncoder().encode(message(x)));
  const s = { owner: x.owner, chaine: x.chaine, numero: x.numero, hash: x.hash, hash_precedent: x.hash_precedent, signature: b64(versDer(sig)), cle_id: cle.cle_id, le: new Date().toISOString() };
  const r = await db.prepare("INSERT OR IGNORE INTO sceaux (owner, chaine, numero, hash, hash_precedent, signature, cle_id, le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(s.owner, s.chaine, s.numero, s.hash, s.hash_precedent, s.signature, s.cle_id, s.le).run();
  if (!r.meta?.changes) return sceller(db, cle, x);   // signé en même temps par un autre appel : relire
  return { ok: true, sceau: s };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!env.DB) return json({ erreur: "Liaison D1 « DB » manquante (Paramètres › Liaisons)." }, 500);
    const db = env.DB;
    await preparer(db);

    // Clé publique : libre (elle sert à vérifier)
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/cle")) {
      const cle = await cleActive(db);
      return json({ service: "signature-caisse", algorithme: "ECDSA P-256 / SHA-256", cle_id: cle.cle_id, cle_publique_pem: cle.pem,
        appaire: !!(await lireConfig(db, "secret_hash")), message_signe: "CAISSE-SCEAU|v1|<établissement>|<chaîne>|<numéro>|<hash>" });
    }
    if (req.method !== "POST") return json({ erreur: "Méthode non autorisée." }, 405);
    let corps; try { corps = await req.json(); } catch { return json({ erreur: "Requête invalide." }, 400); }

    // Appairage : une seule fois
    if (url.pathname === "/appairer") {
      if (await lireConfig(db, "secret_hash")) return json({ erreur: "Service déjà appairé." }, 409);
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(corps.supabase_url || "") || !corps.cle_anon) return json({ erreur: "Adresse Supabase ou clé anon manquante." }, 400);
      const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
      const r = await db.prepare("INSERT OR IGNORE INTO config (cle, valeur) VALUES ('secret_hash', ?)").bind(await sha256(secret)).run();
      if (!r.meta?.changes) return json({ erreur: "Service déjà appairé." }, 409);
      await db.batch([
        db.prepare("INSERT OR REPLACE INTO config (cle, valeur) VALUES ('supabase_url', ?)").bind(corps.supabase_url),
        db.prepare("INSERT OR REPLACE INTO config (cle, valeur) VALUES ('cle_anon', ?)").bind(corps.cle_anon),
        db.prepare("INSERT OR REPLACE INTO config (cle, valeur) VALUES ('appaire_le', ?)").bind(new Date().toISOString()),
      ]);
      const cle = await cleActive(db);
      return json({ secret, cle_id: cle.cle_id, cle_publique_pem: cle.pem });
    }

    // Toutes les autres demandes : secret d'appairage obligatoire
    const attendu = await lireConfig(db, "secret_hash");
    const secret = req.headers.get("x-caisse-secret") || "";
    if (!attendu || (await sha256(secret)) !== attendu) return json({ erreur: "Refusé." }, 403);

    if (url.pathname === "/sceller") {
      const lot = Array.isArray(corps.lot) ? corps.lot.slice(0, 300) : [];
      const cle = await cleActive(db);
      const faits = [], refus = [], bloquees = new Set();
      for (const x of lot.sort((a, b) => (a.owner + a.chaine).localeCompare(b.owner + b.chaine) || a.numero - b.numero)) {
        const ch = `${x.owner}|${x.chaine}`;
        if (bloquees.has(ch)) continue;
        x.numero = Number(x.numero); x.hash_precedent = x.hash_precedent || "";
        if (!CHAINES.includes(x.chaine) || !/^[0-9a-f-]{36}$/.test(x.owner) || !/^[0-9a-f]{64}$/.test(x.hash) || !(x.numero >= 1)) { refus.push({ ...x, raison: "invalide" }); bloquees.add(ch); continue; }
        const r = await sceller(db, cle, x);
        if (r.ok) faits.push(r.sceau); else { refus.push({ owner: x.owner, chaine: x.chaine, numero: x.numero, raison: r.raison }); bloquees.add(ch); }
      }
      // Retour des sceaux à la caisse
      let retour = null;
      if (faits.length) {
        const base = await lireConfig(db, "supabase_url"), anon = await lireConfig(db, "cle_anon");
        try {
          const r = await fetch(`${base}/rest/v1/rpc/caisse_sceaux_enregistrer`, { method: "POST",
            // clé « publishable » (sb_publishable_…) : en-tête apikey seul ; ancienne clé anon (JWT) : aussi en Authorization
            headers: { "Content-Type": "application/json", apikey: anon, ...(anon.split(".").length === 3 ? { Authorization: `Bearer ${anon}` } : {}) },
            body: JSON.stringify({ p_secret: secret, p_sceaux: faits.map(({ hash_precedent, ...s }) => s) }) });
          retour = r.ok ? await r.json() : { erreur: r.status };
        } catch (e) { retour = { erreur: String(e) }; }
      }
      return json({ signes: faits.length, refus, retour });
    }

    // Registre externe : un sceau tel que le service l'a signé (preuve indépendante de la base)
    if (url.pathname === "/registre") {
      const s = await db.prepare("SELECT * FROM sceaux WHERE owner = ? AND chaine = ? AND numero = ?").bind(corps.owner, corps.chaine, Number(corps.numero)).first();
      return json(s || { trouve: false });
    }
    return json({ erreur: "Adresse inconnue." }, 404);
  },
};
