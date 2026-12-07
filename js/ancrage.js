// Ancrage externe des données fiscales (v16).
// Après chaque clôture journalière, la base crée un « sceau » : l'empreinte SHA-256 de l'état des chaînes
// (dernier ticket, dernier événement du journal, dernière clôture). Ce module l'envoie à des serveurs
// d'horodatage publics et gratuits (OpenTimestamps, ancrés dans Bitcoin) et range la preuve dans la base.
// Ensuite, plus personne, pas même le propriétaire de la base, ne peut réécrire un ticket scellé sans que ça se voie.

export const CALENDRIERS = ['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com', 'https://ots.btc.catallaxy.com'];

const hexOctets = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const versB64 = u8 => { let s = ''; for (const o of u8) s += String.fromCharCode(o); return btoa(s); };
const deB64 = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));

// Envoie une empreinte (64 caractères hexadécimaux) à un calendrier ; renvoie sa réponse (preuve partielle) en base64
export async function horodater(empreinte, calendrier, delai = 15000) {
  if (!/^[0-9a-f]{64}$/.test(empreinte)) throw new Error('Empreinte invalide.');
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), delai);
  try {
    const r = await fetch(`${calendrier}/digest`, {
      method: 'POST', body: hexOctets(empreinte), signal: ctrl.signal,
      headers: { Accept: 'application/vnd.opentimestamps.v1', 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!r.ok) throw new Error(`Calendrier ${calendrier} : erreur ${r.status}`);
    const octets = new Uint8Array(await r.arrayBuffer());
    if (!octets.length || octets.length > 8192) throw new Error(`Calendrier ${calendrier} : réponse invalide`);
    return versB64(octets);
  } finally { clearTimeout(minuteur); }
}

let enCours = false;
// lister() → [{ id, empreinte }] ; enregistrer(id, calendrier, preuveB64) → enregistre dans la base
export async function ancrerEnAttente(lister, enregistrer) {
  if (enCours || (typeof navigator !== 'undefined' && navigator.onLine === false)) return { sceaux: 0, preuves: 0 };
  enCours = true;
  try {
    const sceaux = await lister();
    let preuves = 0;
    for (const s of sceaux) {
      const reponses = await Promise.allSettled(CALENDRIERS.map(c => horodater(s.empreinte, c).then(p => [c, p])));
      for (const r of reponses) {
        if (r.status !== 'fulfilled') continue;
        try { await enregistrer(s.id, r.value[0], r.value[1]); preuves++; } catch { /* réessayé au prochain passage */ }
      }
    }
    return { sceaux: sceaux.length, preuves };
  } finally { enCours = false; }
}

// Fichier .ots (format OpenTimestamps) : en-tête, opération SHA-256, empreinte, puis les réponses des calendriers
// (chaque branche sauf la dernière est précédée du marqueur de fourche 0xff).
const ENTETE = [0x00, ...'OpenTimestamps'.split('').map(c => c.charCodeAt(0)), 0x00, 0x00, ...'Proof'.split('').map(c => c.charCodeAt(0)),
  0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94];
export function fichierOts(empreinte, preuvesB64) {
  if (!preuvesB64.length) throw new Error('Aucune preuve pour ce sceau.');
  const morceaux = [Uint8Array.from(ENTETE), Uint8Array.of(0x01, 0x08), hexOctets(empreinte)];
  preuvesB64.forEach((p, i) => {
    if (i < preuvesB64.length - 1) morceaux.push(Uint8Array.of(0xff));
    morceaux.push(deB64(p));
  });
  const total = new Uint8Array(morceaux.reduce((n, m) => n + m.length, 0));
  let pos = 0;
  for (const m of morceaux) { total.set(m, pos); pos += m.length; }
  return total;
}
