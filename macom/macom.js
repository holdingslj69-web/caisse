// Ma Com' — la communication du Bistrot : publier (photo, vidéo, légende), planifier, répondre aux avis, trouver des idées.
// Retouche des photos : studio.js (écran) et photo.js (calcul), dans l'appareil.
// Même compte et même base que la caisse, Brigade et Schedule (supabase/macom_v1.sql). Ne dépend pas de la caisse.
// L'IA (légendes, réponses aux avis, idées) passe par le Worker Cloudflare gratuit de Brigade (CONFIG.iaUrl).
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire } from '../js/outils.js';
import { brancherMenuApplis, proposerPrenom } from '../js/applis.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const echap = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BUCKET = 'macom';
const RESEAUX = { instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', google: 'Google' };
const STATUTS = { idee: 'Idée', a_valider: 'À valider', validee: 'Validée', publiee: 'Publiée' };
const FORMATS = { post: 'Publication', story: 'Story', reel: 'Reel / vidéo' };
const PLATEFORMES = { google: 'Google', tripadvisor: 'TripAdvisor', thefork: 'TheFork', facebook: 'Facebook', autre: 'Autre' };
const MENTION_EVIN = "L'abus d'alcool est dangereux pour la santé, à consommer avec modération.";
const ALCOOL = /\b(alcool\w*|vins?|vigneron\w*|cuv[ée]e?s?|bi[eè]res?|cocktails?|ap[ée]ro\w*|spritz\w*|champagnes?|ros[ée]s?|rhums?|whiske?y|gin|vodka|pastis|ti'?punch|mojitos?|pintes?|shots?|cidres?|liqueurs?|digestifs?|beaujolais|d[ée]gustations?)\b/i;

let moi = null, R = {}, pubs = [], avis = [], medias = [], vue = 'accueil', filtrePlanning = 'avenir', filtreAvis = 'a_repondre', filtrePhotos = 'toutes';
const nouvellesVues = new Set();   // photos « nouvelles » à l'ouverture de la photothèque (gardées pendant la visite)
const estPhototheque = chemin => /\/(phototheque|depots)\//.test(chemin || '');   // ces fichiers ne sont jamais supprimés avec une publication
const urls = new Map();   // chemin du fichier → adresse temporaire signée

// ====================================================================== Petits outils
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = (err ? 'err ' : '') + 'visible';
  clearTimeout(t._t); t._t = setTimeout(() => t.className = '', 3500);
}
const jourISO = d => { const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const dateLongue = d => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dateCourte = d => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const heureCourte = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const pourInput = d => { if (!d) return ''; const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const peutValider = () => moi && moi.niveau !== 'manager';
const etoiles = n => '★'.repeat(n || 0) + '☆'.repeat(5 - (n || 0));
const parleAlcool = t => ALCOOL.test(t || '');

function modale(contenu, classe = '') {
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  fond.innerHTML = `<div class="modale ${classe}" role="dialog" aria-modal="true">${contenu}</div>`;
  document.body.appendChild(fond);
  const fermer = () => fond.remove();
  fond.addEventListener('click', e => { if (e.target === fond) fermer(); });
  fond.querySelectorAll('[data-fermer]').forEach(b => b.addEventListener('click', fermer));
  return { el: fond.firstElementChild, fermer };
}

async function urlMedia(chemin) {
  if (!chemin) return null;
  const c = urls.get(chemin);
  if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(chemin, 3600);
  if (error || !data) return null;
  urls.set(chemin, { url: data.signedUrl, exp: Date.now() + 50 * 60000 });
  return data.signedUrl;
}
// Vignettes : remplies après coup (les adresses signées arrivent du serveur)
function remplirVignettes(racine = document) {
  racine.querySelectorAll('.vignette[data-chemin]').forEach(async v => {
    const u = await urlMedia(v.dataset.chemin);
    if (!u) return;
    v.innerHTML = v.dataset.type === 'video' ? `<video src="${u}#t=0.5" muted playsinline preload="metadata"></video>` : `<img src="${u}" alt="" loading="lazy">`;
  });
}

// ====================================================================== Connexion (même logique que l'espace gérant et Brigade)
async function connexion(identifiant, motdepasse) {
  const id = identifiant.trim();
  if (id.includes('@')) {
    const { error } = await sb.auth.signInWithPassword({ email: id, password: motdepasse });
    if (error) throw new Error(traduire(error.message));
    return;
  }
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/compte-salarie`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
    body: JSON.stringify({ action: 'connexion', login: id.toLowerCase(), password: motdepasse }),
  }).catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Identifiant ou mot de passe incorrect.');
  const { error } = await sb.auth.setSession(j.session);
  if (error) throw new Error(traduire(error.message));
}
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = $('#login-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await demarrer(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});
$('#btn-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
$('#btn-deconnexion').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
$('#btn-deconnexion-depot').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

function ecran(id) { ['#ecran-login', '#ecran-chargement', '#ecran-app'].forEach(s => $(s).hidden = s !== id); }

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return ecran('#ecran-login');
  try { moi = await rpc('macom_moi'); }
  catch (e) {
    ecran('#ecran-login');
    $('#login-erreur').textContent = /macom_moi/.test(e.message)
      ? 'Ma Com\' n\'est pas encore installée dans la base : exécuter supabase/macom_v1.sql dans Supabase.'
      : e.message || 'Ma Com\' est réservée à l\'équipe du Bistrot.';
    $('#btn-sortir').hidden = false;
    return;
  }
  ecran('#ecran-app');
  document.body.classList.toggle('depot-seul', moi.role === 'deposant');
  if (moi.role !== 'deposant') brancherMenuApplis('#logo-applis', 'macom');
  await toutCharger();
  allerA(moi.role === 'deposant' ? 'depot' : (location.hash.slice(1) || 'accueil'));
  if ('prenom' in moi && !moi.prenom) proposerPrenom(null, p => rpc('prenom_definir', { p_prenom: p }));
}

async function toutCharger() {
  if (moi.role === 'deposant') {   // un salarié autorisé ne charge que ses propres dépôts (la base ne lui montre rien d'autre)
    const r = await sb.from('macom_medias').select('*').order('cree_le', { ascending: false }).limit(300);
    medias = r.data || [];
    return;
  }
  const r4 = sb.from('macom_medias').select('*').order('cree_le', { ascending: false }).limit(2000);
  const [r1, r2, r3] = await Promise.all([
    sb.from('macom_reglages').select('*').maybeSingle(),
    sb.from('macom_publications').select('*').order('prevue_le', { ascending: true, nullsFirst: false }).limit(500),
    sb.from('macom_avis').select('*').order('recu_le', { ascending: false }).limit(300),
  ]);
  if (r1.error || r2.error || r3.error) toast('Chargement incomplet : ' + traduire((r1.error || r2.error || r3.error).message), true);
  R = r1.data || {}; pubs = r2.data || []; avis = r3.data || [];
  medias = (await r4).data || [];
  const nv = medias.filter(m => !m.vu).length;
  ['#pastille-photos', '#pastille-photos-bas'].forEach(s => { $(s).hidden = !nv; $(s).textContent = nv; });
  $('#tuile-photos').textContent = nv ? `${nv} nouvelle${nv > 1 ? 's' : ''} photo${nv > 1 ? 's' : ''} de l'équipe` : `${medias.length} photo${medias.length > 1 ? 's' : ''} et vidéo${medias.length > 1 ? 's' : ''}`;
  $('#etab').textContent = R.nom_commerce || 'Le Bistrot';
  const n = avis.filter(a => a.statut === 'a_repondre').length;
  ['#pastille-avis', '#pastille-avis-bas'].forEach(s => { $(s).hidden = !n; $(s).textContent = n; });
  $('#tuile-avis').textContent = n ? `${n} avis à répondre` : 'Répondre aux avis';
}

// ====================================================================== Navigation
function allerA(v) {
  if (moi.role === 'deposant') v = 'depot';
  else if (!['accueil', 'planning', 'photos', 'avis', 'idees', 'reglages'].includes(v)) v = 'accueil';
  vue = v;
  $$('.vue').forEach(el => el.hidden = el.id !== 'vue-' + v);
  $$('[data-vue]').forEach(b => b.classList.toggle('actif', b.dataset.vue === v));
  history.replaceState(null, '', '#' + v);
  ({ accueil: rendreAccueil, planning: rendrePlanning, photos: rendrePhotos, depot: rendreDepot, avis: rendreAvis, idees: rendreIdees, reglages: rendreReglages })[v]();
  window.scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-vue], [data-vue-lien], [data-action="publier"], [data-action="studio"]');
  if (!b || b.closest('.modale')) return;
  if (b.dataset.action === 'publier') return editeur();
  if (b.dataset.action === 'studio') { const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' }); i.addEventListener('change', () => { if (i.files[0]) studioLibre(i.files[0]); }); return i.click(); }
  allerA(b.dataset.vue || b.dataset.vueLien);
});

// ====================================================================== Accueil
function lignePub(p) {
  const quand = p.prevue_le ? `${dateCourte(p.prevue_le)} · ${heureCourte(p.prevue_le)}` : 'Pas de date';
  return `<button class="pub" data-pub="${p.id}">
    <span class="vignette" ${p.media_chemin ? `data-chemin="${echap(p.media_chemin)}" data-type="${p.media_type}"` : ''}>${p.media_type === 'video' ? '▶' : '✎'}</span>
    <span><span class="t">${echap(p.titre || (p.texte || '').slice(0, 60) || 'Sans titre')}</span>
      <span class="s"><span class="statut ${p.statut}">${STATUTS[p.statut]}</span> ${quand}
        ${(p.reseaux || []).map(r => `<span class="reseau">${RESEAUX[r]}</span>`).join('')}</span></span></button>`;
}
function brancherPubs(racine) {
  racine.querySelectorAll('[data-pub]').forEach(b => b.addEventListener('click', () => editeur(pubs.find(p => p.id === b.dataset.pub))));
  remplirVignettes(racine);
}
function debutSemaine(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

function rendreAccueil() {
  const h = new Date().getHours();
  $('#bonjour').textContent = `${h < 18 ? 'Bonjour' : 'Bonsoir'} ${String(moi.nom).split(' ')[0]}`;
  const d0 = debutSemaine(), d1 = new Date(d0.getTime() + 7 * 864e5);
  const semaine = pubs.filter(p => p.prevue_le && new Date(p.prevue_le) >= d0 && new Date(p.prevue_le) < d1 && p.statut !== 'idee');
  const vise = R.publications_semaine ?? 3;
  const maintenant = Date.now();
  const prochains3j = pubs.filter(p => p.prevue_le && new Date(p.prevue_le) >= maintenant && new Date(p.prevue_le) < maintenant + 3 * 864e5 && p.statut !== 'idee');
  let conseil = '';
  if (vise && !prochains3j.length) conseil = `<div class="alerte-douce">Rien de prévu dans les 3 prochains jours. <button class="lien" data-vue-lien="idees">Voir les idées de l'agent</button></div>`;
  else if (vise && semaine.length < vise) conseil = `<div class="alerte-douce">Encore ${vise - semaine.length} publication${vise - semaine.length > 1 ? 's' : ''} à prévoir cette semaine pour garder ton rythme.</div>`;
  $('#rythme').innerHTML = `<div class="small muted">Cette semaine</div>
    <b>${semaine.length}</b> publication${semaine.length > 1 ? 's' : ''} prévue${semaine.length > 1 ? 's' : ''} sur ${vise} visée${vise > 1 ? 's' : ''}
    <div class="jauge"><div style="width:${vise ? Math.min(100, Math.round(semaine.length / vise * 100)) : 100}%"></div></div>${conseil}`;
  const nouvelles = medias.filter(m => !m.vu);
  $('#bloc-nouvelles').hidden = !nouvelles.length;
  $('#bande-nouvelles').innerHTML = nouvelles.slice(0, 12).map(m => vignette(m)).join('');
  const aValider = pubs.filter(p => p.statut === 'a_valider');
  $('#bloc-a-valider').hidden = !aValider.length;
  $('#liste-a-valider').innerHTML = aValider.map(lignePub).join('');
  const proch = pubs.filter(p => p.statut !== 'publiee' && p.statut !== 'idee' && p.prevue_le && new Date(p.prevue_le) >= maintenant - 864e5).slice(0, 5);
  $('#liste-prochaines').innerHTML = proch.length ? proch.map(lignePub).join('') : `<p class="vide">Aucune publication prévue. Touche « Publier une photo ou une vidéo » pour commencer.</p>`;
  brancherPubs($('#vue-accueil'));
}

// ====================================================================== Planning
$('#filtres-planning').addEventListener('click', e => {
  const b = e.target.closest('[data-filtre]'); if (!b) return;
  filtrePlanning = b.dataset.filtre;
  $$('#filtres-planning .puce').forEach(x => x.classList.toggle('actif', x === b));
  rendrePlanning();
});
function rendrePlanning() {
  const aujourdhui = jourISO(new Date());
  let liste;
  if (filtrePlanning === 'avenir') liste = pubs.filter(p => p.statut !== 'publiee' && p.statut !== 'idee' && p.prevue_le && jourISO(p.prevue_le) >= aujourdhui);
  else liste = pubs.filter(p => p.statut === filtrePlanning);
  if (filtrePlanning === 'publiee') liste = [...liste].sort((a, b) => new Date(b.publiee_le || b.prevue_le) - new Date(a.publiee_le || a.prevue_le));
  if (!liste.length) {
    $('#planning').innerHTML = `<p class="vide">${filtrePlanning === 'avenir' ? 'Rien de prévu pour l\'instant.' : 'Rien ici pour l\'instant.'}</p>`;
    return;
  }
  const groupes = new Map();
  for (const p of liste) {
    const k = p.prevue_le ? jourISO(filtrePlanning === 'publiee' ? (p.publiee_le || p.prevue_le) : p.prevue_le) : 'sans';
    if (!groupes.has(k)) groupes.set(k, []);
    groupes.get(k).push(p);
  }
  $('#planning').innerHTML = [...groupes].map(([k, ps]) => `<div class="jour ${k === aujourdhui ? 'aujourdhui' : ''}">${k === 'sans' ? 'Sans date' : dateLongue(k + 'T12:00')}</div>
    <div class="liste">${ps.map(lignePub).join('')}</div>`).join('');
  brancherPubs($('#planning'));
}

// ====================================================================== Photo : recadrage et retouche automatique (dans le téléphone, rien n'est envoyé)
const CADRES = { original: null, carre: 1, portrait: 4 / 5, story: 9 / 16 };
async function preparerPhoto(fichier, cadre = 'portrait', retouche = true, maxi = 1440) {
  const img = await createImageBitmap(fichier);
  let sx = 0, sy = 0, sw = img.width, sh = img.height;
  const ratio = CADRES[cadre];
  if (ratio) {
    if (sw / sh > ratio) { const n = Math.round(sh * ratio); sx = Math.round((sw - n) / 2); sw = n; }
    else { const n = Math.round(sw / ratio); sy = Math.round((sh - n) / 2); sh = n; }
  }
  const k = Math.min(1, maxi / Math.max(sw, sh));   // 1 440 px : la taille utilisée par Instagram
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  if (retouche) retoucher(ctx, c.width, c.height);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.88));
  return { blob, url: URL.createObjectURL(blob) };
}
// Niveaux automatiques (1 % des pixels coupés de chaque côté), un peu plus de couleur et de chaleur
function retoucher(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h), p = d.data, hist = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 16) hist[(p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let bas = 0, haut = 255, cumul = 0;
  for (let v = 0; v < 256; v++) { cumul += hist[v]; if (cumul > total * 0.01) { bas = v; break; } }
  cumul = 0;
  for (let v = 255; v >= 0; v--) { cumul += hist[v]; if (cumul > total * 0.01) { haut = v; break; } }
  if (haut - bas < 40) { bas = 0; haut = 255; }
  const echelle = 255 / Math.max(1, haut - bas), sat = 1.15;
  for (let i = 0; i < p.length; i += 4) {
    let r = (p[i] - bas) * echelle, g = (p[i + 1] - bas) * echelle, b = (p[i + 2] - bas) * echelle;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    p[i] = Math.max(0, Math.min(255, r * 1.02)); p[i + 1] = Math.max(0, Math.min(255, g)); p[i + 2] = Math.max(0, Math.min(255, b * 0.98));
  }
  ctx.putImageData(d, 0, 0);
}
// Retouche professionnelle automatique ; si l'appareil est trop ancien, la retouche simple ci-dessus prend le relais
const chargerStudio = () => import('./studio.js');
async function retouchePro(fichier, cadre, etat = null, masque = null) {
  try { const S = await chargerStudio(); const blob = await S.developper(fichier, etat ? { ...etat, cadre } : S.etatNeuf(cadre), masque); return { blob, url: URL.createObjectURL(blob) }; }
  catch (e) { console.warn('studio', e); return preparerPhoto(fichier, cadre, true); }
}
async function studio(fichier, options) {
  try { const S = await chargerStudio(); return await S.ouvrirStudio(fichier, { signature: R.nom_commerce || '', ...options }); }
  catch { toast('Le studio n\'a pas pu s\'ouvrir : vérifie la connexion.', true); return null; }
}
function telecharger(blob) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `photo-bistrot-${new Date().toISOString().slice(0, 10)}.jpg` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
const FINS_STUDIO = [['publier', 'Publier'], ['garder', 'Photothèque'], ['telecharger', 'Télécharger']];
// Studio photo ouvert depuis l'accueil ou la photothèque : une photo de l'appareil, ou une photo déjà déposée (l'originale est toujours gardée)
async function studioLibre(fichier, x = null) {
  const r = await studio(fichier, { actions: FINS_STUDIO }); if (!r) return;
  if (r.action === 'telecharger') return telecharger(r.blob);
  if (r.action === 'publier') return editeur(null, x, { fichier, type: 'image', lib: x || undefined, etat: r.etat, masque: r.masque, blob: r.blob, url: URL.createObjectURL(r.blob) });
  if (!x) return deposer([new File([r.blob], 'studio.jpg', { type: 'image/jpeg' })]);
  const chemin = `${moi.etablissement}/phototheque/${crypto.randomUUID()}.jpg`, up = await sb.storage.from(BUCKET).upload(chemin, r.blob, { contentType: 'image/jpeg', upsert: false });
  const ins = up.error ? up : await sb.from('macom_medias').insert({ chemin, type: 'image', note: `${x.note || ''} (studio)`.trim().slice(0, 300), personnes: x.personnes, personnes_accord: x.personnes_accord, cession_droits: true, owner_id: moi.etablissement, depose_par: moi.uid });
  if (ins.error) { if (!up.error) await sb.storage.from(BUCKET).remove([chemin]); telecharger(r.blob); return toast('Pas enregistrée dans la photothèque : je te la télécharge pour ne pas la perdre.', true); }
  await toutCharger(); allerA('photos'); toast('Nouvelle photo dans la photothèque ✓ L\'originale est gardée.');
}
const enBase64 = blob => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(blob); });

// ====================================================================== IA (Worker Cloudflare gratuit de Brigade)
async function demanderIA(consigne, images = []) {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) throw new Error('Session expirée, reconnecte-toi.');
  let r;
  try {
    r = await fetch(CONFIG.iaUrl || `${CONFIG.supabaseUrl}/functions/v1/brigade-ia`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ prompt: consigne, images }),
    });
  } catch { throw new Error('Pas de connexion internet.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'L\'assistant ne répond pas pour le moment.');
  return String(j.texte || '').trim();
}
function lireJSON(t) {
  const s = String(t || '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(s); } catch {}
  const i = Math.min(...['{', '['].map(c => s.indexOf(c)).filter(x => x >= 0)), j = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (isFinite(i) && j > i) { try { return JSON.parse(s.slice(i, j + 1)); } catch {} }
  throw new Error('Réponse de l\'assistant illisible, réessaie.');
}
const contexteMarque = () => `Commerce : ${R.nom_commerce || 'Le Bistrot'} (${R.type_commerce || 'bistrot'}), à ${R.ville || 'Lyon'}.
Ton de la communication : ${R.ton || 'chaleureux et simple'}.${R.a_eviter ? `\nÀ éviter absolument : ${R.a_eviter}.` : ''}`;
const REGLES = `Règles obligatoires (droit français) :
- Loi Évin : ne jamais inciter à boire de l'alcool ni l'associer à la fête, la réussite, la séduction, le sport ou la convivialité excessive. Si une boisson alcoolisée est évoquée, rester factuel (origine, cépage, vigneron, goût, degré) et terminer par « ${MENTION_EVIN} ».
- Ne rien inventer : pas de prix, de promotion, de date ou de produit qui n'est pas dans les informations données.
- Pas de faux avis, pas de superlatifs trompeurs (« le meilleur de Lyon »).`;

// ====================================================================== Éditeur de publication
function editeur(p = null, depuis = null, pret = null) {
  const nouveau = !p;
  p = p ? { ...p } : { titre: '', texte: '', reseaux: ['instagram'], format: 'post', statut: 'idee', prevue_le: prochainCreneau(), personnes_accord: false };
  let media = null;            // nouveau fichier choisi : { fichier, type, blob, url }
  let cadre = 'portrait', retouche = true;
  const publiee = p.statut === 'publiee';
  const m = modale(`<form class="editeur-form">
    <div class="titre-ligne"><h2>${nouveau ? 'Nouvelle publication' : 'Publication'}</h2><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <div class="zone-media" id="zm"></div>
    <label>Titre (pour toi)<input name="titre" maxlength="120" placeholder="Ex. : Le croque du moment" value="${echap(p.titre)}"></label>
    <label>Notes pour l'assistant <small>(facultatif)</small><input name="notes" maxlength="300" placeholder="Ex. : comté 18 mois, jambon à la truffe, servi avec salade"></label>
    <label>Texte de la publication
      <textarea name="texte" rows="6" maxlength="2200" placeholder="La légende qui accompagnera la photo">${echap(p.texte)}</textarea></label>
    <div class="compteur" id="cpt"></div>
    <div class="actions" style="justify-content:flex-start;margin-top:0"><button type="button" class="btn ia" id="btn-legende">✦ Écrire la légende avec l'assistant</button></div>
    <p class="erreur" id="err-ia"></p>
    <div class="evin" id="evin" hidden>🍷 <b>Loi Évin</b> : ce texte parle d'alcool. Reste factuel (origine, cépage, vigneron, goût), sans associer l'alcool à la fête ou à la réussite.
      La mention « ${MENTION_EVIN} » sera ajoutée automatiquement.</div>
    <label>Où publier</label>
    <div class="bloc-choix" id="choix-reseaux">${Object.entries(RESEAUX).map(([k, v]) => `<button type="button" class="puce ${p.reseaux.includes(k) ? 'actif' : ''}" data-reseau="${k}">${v}</button>`).join('')}</div>
    <label>Format</label>
    <div class="bloc-choix" id="choix-format">${Object.entries(FORMATS).map(([k, v]) => `<button type="button" class="puce ${p.format === k ? 'actif' : ''}" data-format="${k}">${v}</button>`).join('')}</div>
    <label>Date et heure prévues<input name="prevue_le" type="datetime-local" value="${pourInput(p.prevue_le)}"></label>
    <label class="case"><input type="checkbox" name="personnes"> On reconnaît des personnes (équipe, clients) sur la photo ou la vidéo</label>
    <label class="case" id="case-accord" hidden><input type="checkbox" name="personnes_accord" ${p.personnes_accord ? 'checked' : ''}> J'ai l'accord de chaque personne reconnaissable pour cette publication (droit à l'image)</label>
    <p class="erreur" id="err-editeur" role="alert"></p>
    <div class="actions">
      ${!nouveau ? '<button type="button" class="btn danger" id="btn-supprimer">Supprimer</button>' : ''}
      ${publiee ? '<button type="button" class="btn" id="btn-depublier">Remettre en validée</button>' : `
        <button type="button" class="btn" data-statut="idee">Garder en idée</button>
        ${peutValider() ? '<button type="button" class="btn primary" data-statut="validee">Valider</button>' : '<button type="button" class="btn primary" data-statut="a_valider">Envoyer pour validation</button>'}`}
      ${p.statut === 'validee' || publiee ? `<button type="button" class="btn primary" id="btn-publier">${publiee ? 'Republier' : 'Publier maintenant'}</button>` : ''}
    </div>
  </form>`, 'editeur');
  const f = m.el.querySelector('form');
  if (p.personnes_accord) { f.personnes.checked = true; $('#case-accord').hidden = false; }
  f.personnes.addEventListener('change', () => { m.el.querySelector('#case-accord').hidden = !f.personnes.checked; });

  // --- Média
  const zm = m.el.querySelector('#zm');
  async function afficherMedia() {
    if (media) {
      zm.innerHTML = media.type === 'video'
        ? `<video class="apercu-media" src="${media.url}" controls playsinline></video>`
        : `<img class="apercu-media" src="${media.url}" alt="Aperçu">
           <div class="reglages-photo">${Object.entries({ portrait: 'Portrait 4:5', carre: 'Carré', story: 'Story 9:16', original: 'Original' })
             .map(([k, v]) => `<button type="button" class="puce ${cadre === k ? 'actif' : ''}" data-cadre="${k}">${v}</button>`).join('')}
             ${media.etat ? '' : `<button type="button" class="puce ${retouche ? 'actif' : ''}" data-retouche>✦ Retouche auto</button>`}</div>
           <button type="button" class="btn studio-b" data-studio>✨ ${media.etat ? 'Reprendre dans le studio photo' : 'Ouvrir le studio photo'}</button>`;
      zm.insertAdjacentHTML('beforeend', `<button type="button" class="lien" data-changer>Changer de photo ou de vidéo</button>${medias.length ? ' · <button type="button" class="lien" data-phototheque>Photothèque</button>' : ''}`);
    } else if (p.media_chemin) {
      const u = await urlMedia(p.media_chemin);
      zm.innerHTML = (p.media_type === 'video' ? `<video class="apercu-media" src="${u}" controls playsinline></video>` : `<img class="apercu-media" src="${u}" alt="Aperçu">`)
        + `<button type="button" class="lien" data-changer>Changer de photo ou de vidéo</button>${medias.length ? ' · <button type="button" class="lien" data-phototheque>Photothèque</button>' : ''}`;
    } else {
      zm.innerHTML = `<label class="choisir" style="cursor:pointer"><span style="font-size:2rem">📷</span><b>Ajouter une photo ou une vidéo</b>
        <span class="small">Prends-la maintenant ou choisis-la dans ta galerie</span>
        <input type="file" accept="image/*,video/*" hidden data-fichier></label>
        ${medias.length ? '<button type="button" class="btn" data-phototheque>▣ Choisir dans la photothèque</button>' : ''}`;
    }
  }
  zm.addEventListener('click', async e => {
    if (e.target.closest('[data-phototheque]')) { const x = await choisirDansPhototheque(); if (x) prendreDeLaPhototheque(x); return; }
    if (e.target.closest('[data-changer]')) {
      const i = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*,video/*' });
      i.addEventListener('change', () => choisir(i.files[0])); i.click(); return;
    }
    if (e.target.closest('[data-studio]')) {
      const r = await studio(media.fichier, { etat: media.etat ? { ...media.etat, cadre } : null, masque: media.masque, cadre, actions: [['ok', 'Utiliser cette photo']] });
      if (r) { Object.assign(media, { blob: r.blob, url: URL.createObjectURL(r.blob), etat: r.etat, masque: r.masque }); cadre = r.etat.cadre; afficherMedia(); } return;
    }
    const c = e.target.closest('[data-cadre]');
    if (c) { cadre = c.dataset.cadre; await refaire(); return; }
    if (e.target.closest('[data-retouche]')) { retouche = !retouche; await refaire(); }
  });
  zm.addEventListener('change', e => { if (e.target.matches('[data-fichier]')) choisir(e.target.files[0]); });
  async function choisir(fichier) {
    if (!fichier) return;
    const err = m.el.querySelector('#err-editeur'); err.textContent = '';
    if (fichier.type.startsWith('video/')) {
      if (fichier.size > 50 * 1024 * 1024) { err.textContent = 'Vidéo trop lourde (50 Mo au maximum) : raccourcis-la ou envoie-la en qualité « HD » plutôt que « 4K ».'; return; }
      media = { fichier, type: 'video', blob: fichier, url: URL.createObjectURL(fichier) };
      if (p.format === 'post') choisirFormat('reel');
    } else if (fichier.type.startsWith('image/') || /\.(heic|jpe?g|png|webp)$/i.test(fichier.name)) {
      media = { fichier, type: 'image' };
      await refaire();
    } else { err.textContent = 'Ce fichier n\'est ni une photo ni une vidéo.'; return; }
    afficherMedia();
  }
  // Une photo ou une vidéo de la photothèque : la photo est recadrée/retouchée (nouvelle copie), la vidéo est reprise telle quelle
  async function prendreDeLaPhototheque(x) {
    const err = m.el.querySelector('#err-editeur'); err.textContent = '';
    const u = await urlMedia(x.chemin);
    if (!u) { err.textContent = 'Fichier introuvable dans la photothèque.'; return; }
    if (x.type === 'video') {
      media = { type: 'video', lib: x, url: u };
      if (p.format === 'post') choisirFormat('reel');
      return afficherMedia();
    }
    const b = await fetch(u).then(r => r.blob()).catch(() => null);
    if (!b) { err.textContent = 'Photo illisible, réessaie.'; return; }
    media = { fichier: new File([b], 'photo.jpg', { type: b.type || 'image/jpeg' }), type: 'image', lib: x };
    if (x.personnes) { f.personnes.checked = true; m.el.querySelector('#case-accord').hidden = false; f.personnes_accord.checked = !!x.personnes_accord; }
    await refaire();
  }
  async function refaire() {
    try { m.el.querySelector('.apercu-media')?.classList.add('patiente'); Object.assign(media, retouche || media.etat ? await retouchePro(media.fichier, cadre, media.etat, media.masque) : await preparerPhoto(media.fichier, cadre, false)); if (media.etat) media.etat.cadre = cadre; }
    catch { m.el.querySelector('#err-editeur').textContent = 'Photo illisible : essaie en JPEG (sur iPhone : Réglages › Appareil photo › Formats › « Le plus compatible »).'; media = null; }
    afficherMedia();
  }
  if (pret) {   // photo déjà faite au studio
    media = pret; cadre = pret.etat.cadre; if (cadre === 'story') choisirFormat('story');
    if (depuis?.personnes) { f.personnes.checked = true; m.el.querySelector('#case-accord').hidden = false; f.personnes_accord.checked = !!depuis.personnes_accord; }
    afficherMedia();
  } else if (depuis) prendreDeLaPhototheque(depuis); else afficherMedia();

  // --- Réseaux et format
  m.el.querySelector('#choix-reseaux').addEventListener('click', e => {
    const b = e.target.closest('[data-reseau]'); if (!b) return;
    b.classList.toggle('actif');
    p.reseaux = [...m.el.querySelectorAll('#choix-reseaux .actif')].map(x => x.dataset.reseau);
  });
  function choisirFormat(k) { p.format = k; m.el.querySelectorAll('#choix-format .puce').forEach(x => x.classList.toggle('actif', x.dataset.format === k)); }
  m.el.querySelector('#choix-format').addEventListener('click', e => { const b = e.target.closest('[data-format]'); if (b) choisirFormat(b.dataset.format); });

  // --- Texte : compteur et loi Évin
  const majTexte = () => {
    const t = f.texte.value, n = t.length, cpt = m.el.querySelector('#cpt');
    cpt.textContent = `${n} / 2 200`; cpt.classList.toggle('trop', n > 2200);
    m.el.querySelector('#evin').hidden = !parleAlcool(t + ' ' + f.titre.value);
  };
  f.texte.addEventListener('input', majTexte); f.titre.addEventListener('input', majTexte); majTexte();

  // --- Légende par l'assistant (il regarde la photo si elle est là)
  m.el.querySelector('#btn-legende').addEventListener('click', async () => {
    const b = m.el.querySelector('#btn-legende'), err = m.el.querySelector('#err-ia');
    err.textContent = ''; b.disabled = true; b.textContent = 'L\'assistant écrit…';
    try {
      const images = [];
      if (media && media.type === 'image' && media.blob) images.push({ type: 'image/jpeg', data: await enBase64(media.blob) });
      else if (!media && p.media_type === 'image' && p.media_chemin) {
        const u = await urlMedia(p.media_chemin); const bl = u && await fetch(u).then(r => r.blob()).catch(() => null);
        if (bl) images.push({ type: 'image/jpeg', data: await enBase64(bl) });
      }
      const consigne = `${contexteMarque()}
Écris la légende d'une publication ${p.reseaux.map(r => RESEAUX[r]).join(', ') || 'Instagram'} (format : ${FORMATS[p.format]}).
Sujet : ${f.titre.value || 'voir la photo'}. ${f.notes.value ? 'Informations données par le gérant : ' + f.notes.value + '.' : ''}
${images.length ? 'Décris avec appétit ce que montre la photo, sans inventer d\'ingrédient que tu ne vois pas ou qui n\'est pas dans les informations.' : ''}
Longueur : 2 à 5 phrases courtes, en français, tutoiement ou vouvoiement selon le ton indiqué, 1 à 3 émojis au plus, une invitation simple à venir (sans pression).
Termine par une ligne de 5 à 8 hashtags pertinents${R.hashtags ? ` dont ceux-ci : ${R.hashtags}` : ''}.
${REGLES}
Réponds uniquement avec le texte de la légende, sans guillemets ni explication.`;
      const t = (await demanderIA(consigne, images)).replace(/^["«»\s]+|["«»\s]+$/g, '');
      f.texte.value = t.slice(0, 2200); majTexte();
    } catch (e) { err.textContent = e.message; }
    finally { b.disabled = false; b.textContent = '✦ Réécrire la légende avec l\'assistant'; }
  });

  // --- Enregistrer
  async function enregistrer(statut) {
    const err = m.el.querySelector('#err-editeur'); err.textContent = '';
    let texte = f.texte.value.trim();
    if (!p.reseaux.length) return err.textContent = 'Choisis au moins un réseau.', null;
    if (statut !== 'idee' && !f.prevue_le.value) return err.textContent = 'Choisis une date de publication.', null;
    if (statut !== 'idee' && !media && !p.media_chemin && p.format !== 'post') return err.textContent = 'Une story ou un reel a besoin d\'une photo ou d\'une vidéo.', null;
    if (f.personnes.checked && !f.personnes_accord.checked) return err.textContent = 'Sans l\'accord des personnes reconnaissables, on ne publie pas (droit à l\'image).', null;
    const surPhoto = media?.etat?.texte; const alcool = parleAlcool(texte + ' ' + f.titre.value + (surPhoto && surPhoto.modele !== 'aucun' ? ` ${surPhoto.l1} ${surPhoto.l2}` : ''));
    if (alcool && !texte.includes(MENTION_EVIN)) texte = (texte ? texte.slice(0, 2200 - MENTION_EVIN.length - 2) + '\n\n' : '') + MENTION_EVIN;
    const ligne = {
      titre: f.titre.value.trim(), texte, reseaux: p.reseaux, format: p.format, statut,
      prevue_le: f.prevue_le.value ? new Date(f.prevue_le.value).toISOString() : null,
      alcool, personnes_accord: f.personnes.checked && f.personnes_accord.checked,
    };
    m.el.classList.add('occupe');
    try {
      let ancien = null;
      if (media && media.lib && media.type === 'video') {   // vidéo de la photothèque : pas de copie
        ancien = p.media_chemin; ligne.media_chemin = media.lib.chemin; ligne.media_type = 'video'; ligne.media_id = media.lib.id;
      } else if (media) {
        const ext = media.type === 'video' ? (media.fichier.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') : 'jpg';
        const chemin = `${moi.etablissement}/${crypto.randomUUID()}.${ext}`;
        const type = media.type === 'video' ? (media.fichier.type || 'video/mp4') : 'image/jpeg';
        const { error } = await sb.storage.from(BUCKET).upload(chemin, media.blob, { contentType: type, upsert: false });
        if (error) throw new Error('Envoi du fichier impossible : ' + traduire(error.message));
        ancien = p.media_chemin; ligne.media_chemin = chemin; ligne.media_type = media.type; ligne.media_id = media.lib ? media.lib.id : null;
      }
      const r = nouveau
        ? await sb.from('macom_publications').insert(ligne).select().single()
        : await sb.from('macom_publications').update(ligne).eq('id', p.id).select().single();
      if (r.error) throw new Error(traduire(r.error.message));
      if (ancien && !estPhototheque(ancien)) await sb.storage.from(BUCKET).remove([ancien]);
      await toutCharger();
      return r.data;
    } catch (e) { err.textContent = e.message; return null; }
    finally { m.el.classList.remove('occupe'); }
  }
  m.el.querySelectorAll('[data-statut]').forEach(b => b.addEventListener('click', async () => {
    const d = await enregistrer(b.dataset.statut);
    if (!d) return;
    toast({ idee: 'Gardée dans tes idées', a_valider: 'Envoyée au gérant pour validation', validee: 'Publication validée ✓' }[b.dataset.statut]);
    m.fermer(); allerA(vue);
  }));
  m.el.querySelector('#btn-publier')?.addEventListener('click', async () => {
    const d = await enregistrer(p.statut === 'publiee' ? 'publiee' : 'validee');
    if (!d) return;
    m.fermer(); publier(d);
  });
  m.el.querySelector('#btn-depublier')?.addEventListener('click', async () => {
    const d = await enregistrer('validee'); if (d) { m.fermer(); allerA(vue); }
  });
  m.el.querySelector('#btn-supprimer')?.addEventListener('click', async e => {
    const b = e.target;
    if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Confirmer la suppression'; return; }
    const { error } = await sb.from('macom_publications').delete().eq('id', p.id);
    if (error) return m.el.querySelector('#err-editeur').textContent = traduire(error.message);
    if (p.media_chemin && !estPhototheque(p.media_chemin)) await sb.storage.from(BUCKET).remove([p.media_chemin]);
    await toutCharger(); m.fermer(); allerA(vue); toast('Publication supprimée');
  });
}
// Créneau conseillé : demain 11 h, ou 17 h 30 si on est le matin
function prochainCreneau() {
  const d = new Date();
  if (d.getHours() < 15) d.setHours(17, 30, 0, 0); else { d.setDate(d.getDate() + 1); d.setHours(11, 0, 0, 0); }
  return d.toISOString();
}

// ====================================================================== Publier (en un geste depuis le téléphone)
async function publier(p) {
  const reseaux = p.reseaux || [];
  const liens = { instagram: R.lien_instagram || 'https://www.instagram.com/', tiktok: R.lien_tiktok || 'https://www.tiktok.com/', facebook: R.lien_facebook || 'https://www.facebook.com/', google: 'https://business.google.com/' };
  const m = modale(`<h2>Publier</h2>
    <p class="muted small">${echap(p.titre || 'Publication')} · ${reseaux.map(r => RESEAUX[r]).join(', ')}</p>
    <ol class="etapes-publier">
      <li><span>Touche <b>« Partager »</b> : le texte est copié et la photo s'ouvre dans le menu de partage du téléphone. Choisis ${reseaux.map(r => RESEAUX[r]).join(' ou ')}.</span></li>
      <li><span>Dans l'appli, <b>colle le texte</b> (appui long › Coller) puis publie.</span></li>
      <li><span>Reviens ici et touche <b>« C'est publié »</b>.</span></li>
    </ol>
    <div class="actions" style="justify-content:stretch;display:grid">
      <button class="btn primary grand" id="pb-partager">Partager</button>
      <button class="btn" id="pb-telecharger">Sur ordinateur : télécharger la photo et copier le texte</button>
      ${reseaux.map(r => `<a class="btn" href="${echap(liens[r])}" target="_blank" rel="noopener">Ouvrir ${RESEAUX[r]}</a>`).join('')}
      <button class="btn primary" id="pb-fait">✓ C'est publié</button>
      <button class="btn ghost" data-fermer>Plus tard</button>
    </div>
    <p class="erreur" id="pb-err"></p>`);
  const copier = async () => { try { await navigator.clipboard.writeText(p.texte || ''); return true; } catch { return false; } };
  const fichier = async () => {
    if (!p.media_chemin) return null;
    const u = await urlMedia(p.media_chemin);
    const b = await fetch(u).then(r => r.blob());
    const ext = p.media_type === 'video' ? p.media_chemin.split('.').pop() : 'jpg';
    return new File([b], `${(p.titre || 'publication').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || 'publication'}.${ext}`, { type: b.type || (p.media_type === 'video' ? 'video/mp4' : 'image/jpeg') });
  };
  m.el.querySelector('#pb-partager').addEventListener('click', async () => {
    const err = m.el.querySelector('#pb-err'); err.textContent = '';
    const copie = await copier();
    try {
      const fi = await fichier();
      const donnees = fi ? { files: [fi], text: p.texte } : { text: p.texte };
      if (!navigator.share || (fi && navigator.canShare && !navigator.canShare({ files: [fi] }))) throw new Error('partage');
      await navigator.share(donnees);
      toast(copie ? 'Texte copié : colle-le dans l\'appli' : 'Partagé');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      err.textContent = 'Le partage direct n\'est pas possible sur cet appareil : utilise « télécharger la photo et copier le texte ».';
    }
  });
  m.el.querySelector('#pb-telecharger').addEventListener('click', async () => {
    const copie = await copier();
    const fi = await fichier();
    if (fi) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(fi), download: fi.name }); document.body.appendChild(a); a.click(); a.remove(); }
    toast(copie ? 'Texte copié, photo téléchargée' : 'Photo téléchargée');
  });
  m.el.querySelector('#pb-fait').addEventListener('click', async () => {
    const { error } = await sb.from('macom_publications').update({ statut: 'publiee' }).eq('id', p.id);
    if (error) return m.el.querySelector('#pb-err').textContent = traduire(error.message);
    await toutCharger(); m.fermer(); allerA(vue); toast('Bravo, c\'est publié ✓');
  });
}

// ====================================================================== Avis clients
$('#filtres-avis').addEventListener('click', e => {
  const b = e.target.closest('[data-filtre]'); if (!b) return;
  filtreAvis = b.dataset.filtre;
  $$('#filtres-avis .puce').forEach(x => x.classList.toggle('actif', x === b));
  rendreAvis();
});
$('#btn-ajout-avis').addEventListener('click', () => ficheAvis());
function rendreAvis() {
  const liste = avis.filter(a => a.statut === filtreAvis);
  $('#liste-avis').innerHTML = liste.length ? liste.map(a => `<div class="avis">
      <div class="tete"><span><b>${echap(a.auteur || 'Client')}</b> · ${PLATEFORMES[a.plateforme]} · ${new Date(a.recu_le + 'T12:00').toLocaleDateString('fr-FR')}</span>
        <span class="etoiles" aria-label="${a.note || '?'} sur 5">${a.note ? etoiles(a.note) : ''}</span></div>
      <blockquote>${echap(a.texte)}</blockquote>
      ${a.reponse ? `<div class="reponse">${echap(a.reponse)}</div>` : ''}
      <div class="actions" style="justify-content:flex-start"><button class="btn" data-avis="${a.id}">${a.statut === 'repondu' ? 'Voir' : 'Répondre'}</button></div></div>`).join('')
    : `<p class="vide">${filtreAvis === 'a_repondre' ? 'Aucun avis en attente de réponse. 👍' : 'Aucun avis répondu pour l\'instant.'}</p>`;
  $$('#liste-avis [data-avis]').forEach(b => b.addEventListener('click', () => ficheAvis(avis.find(a => a.id === b.dataset.avis))));
  // Lien et QR « laisser un avis »
  const lien = R.lien_google_avis;
  $('#qr-avis').innerHTML = lien ? qrSvg(lien) : `<p class="small">Ajoute d'abord ton lien d'avis Google dans les <button class="lien" data-vue-lien="reglages">réglages</button>.</p>`;
  $('#btn-copier-lien-avis').disabled = $('#btn-imprimer-qr').disabled = !lien;
}
function qrSvg(texte) {
  if (!window.qrcode) return '';
  const q = window.qrcode(0, 'M'); q.addData(texte); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
$('#btn-copier-lien-avis').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(R.lien_google_avis); toast('Lien copié'); } catch { toast('Copie impossible', true); }
});
$('#btn-imprimer-qr').addEventListener('click', () => {
  let z = $('#impression'); if (!z) { z = document.createElement('div'); z.id = 'impression'; document.body.appendChild(z); }
  z.innerHTML = `<h1>Votre avis compte !</h1><p>Scannez pour donner votre avis sur ${echap(R.nom_commerce || 'Le Bistrot')}</p>${qrSvg(R.lien_google_avis)}<p>Merci 🙏</p>`;
  window.print();
});

function ficheAvis(a = null) {
  const nouveau = !a;
  a = a || { plateforme: 'google', auteur: '', note: 5, texte: '', reponse: '', statut: 'a_repondre', recu_le: new Date().toISOString().slice(0, 10) };
  const m = modale(`<form>
    <div class="titre-ligne"><h2>${nouveau ? 'Nouvel avis' : 'Avis de ' + echap(a.auteur || 'client')}</h2><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <div class="deux">
      <label>Plateforme<select name="plateforme">${Object.entries(PLATEFORMES).map(([k, v]) => `<option value="${k}" ${a.plateforme === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Reçu le<input name="recu_le" type="date" value="${a.recu_le}"></label>
    </div>
    <div class="deux">
      <label>Prénom ou pseudo affiché<input name="auteur" maxlength="80" value="${echap(a.auteur)}"></label>
      <label>Note<select name="note">${[5, 4, 3, 2, 1].map(n => `<option value="${n}" ${a.note === n ? 'selected' : ''}>${etoiles(n)}</option>`).join('')}</select></label>
    </div>
    <label>Texte de l'avis<textarea name="texte" rows="4" maxlength="5000" placeholder="Colle ici l'avis du client">${echap(a.texte)}</textarea></label>
    <label>Ta réponse<textarea name="reponse" rows="6" maxlength="4000">${echap(a.reponse)}</textarea></label>
    <div class="actions" style="justify-content:flex-start;margin-top:0"><button type="button" class="btn ia" id="btn-rep-ia">✦ Préparer la réponse avec l'assistant</button></div>
    <p class="small muted">Une réponse publique est lue par tous tes futurs clients : courtoise, personnelle, jamais d'information privée sur le client.</p>
    <p class="erreur" id="err-avis"></p>
    <div class="actions">
      ${!nouveau ? '<button type="button" class="btn danger" id="btn-suppr-avis">Supprimer</button>' : ''}
      <button type="button" class="btn" id="btn-copier-rep">Copier la réponse</button>
      <button type="button" class="btn" id="btn-garder">Enregistrer</button>
      <button type="button" class="btn primary" id="btn-repondu">✓ Réponse publiée</button>
    </div></form>`);
  const f = m.el.querySelector('form'), err = m.el.querySelector('#err-avis');
  m.el.querySelector('#btn-rep-ia').addEventListener('click', async e => {
    const b = e.target; err.textContent = '';
    if (!f.texte.value.trim()) return err.textContent = 'Colle d\'abord le texte de l\'avis.';
    b.disabled = true; b.textContent = 'L\'assistant écrit…';
    try {
      const consigne = `${contexteMarque()}
Un client a laissé cet avis (${f.note.value} étoiles sur 5) sur ${PLATEFORMES[f.plateforme.value]}${f.auteur.value ? `, signé ${f.auteur.value}` : ''} :
"""${f.texte.value.trim()}"""
Écris la réponse publique du gérant, en français : remercie, reprends un point précis de l'avis, et ${Number(f.note.value) <= 3
  ? 'reconnais le problème sans te justifier longuement ni accuser le client, explique en une phrase ce qui sera fait, et invite-le à revenir ou à écrire directement'
  : 'montre que ça fait plaisir, sans en faire trop'}.
4 à 6 phrases au plus, pas de hashtags, au plus un émoji. Ne promets ni remboursement ni cadeau. Ne mentionne aucune information privée.
${REGLES}
Réponds uniquement avec le texte de la réponse, signée « ${moi.nom.split(' ')[0]}, ${R.nom_commerce || 'Le Bistrot'} ».`;
      f.reponse.value = (await demanderIA(consigne)).replace(/^["«»\s]+|["«»\s]+$/g, '').slice(0, 4000);
    } catch (ex) { err.textContent = ex.message; }
    finally { b.disabled = false; b.textContent = '✦ Refaire la réponse avec l\'assistant'; }
  });
  m.el.querySelector('#btn-copier-rep').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(f.reponse.value); toast('Réponse copiée : colle-la sous l\'avis'); } catch { toast('Copie impossible', true); }
  });
  async function sauver(statut) {
    err.textContent = '';
    if (!f.texte.value.trim()) return err.textContent = 'Le texte de l\'avis est vide.', false;
    if (statut === 'repondu' && !f.reponse.value.trim()) return err.textContent = 'Écris d\'abord ta réponse.', false;
    const ligne = { plateforme: f.plateforme.value, recu_le: f.recu_le.value || new Date().toISOString().slice(0, 10), auteur: f.auteur.value.trim(),
      note: Number(f.note.value), texte: f.texte.value.trim(), reponse: f.reponse.value.trim(), statut };
    const r = nouveau ? await sb.from('macom_avis').insert(ligne) : await sb.from('macom_avis').update(ligne).eq('id', a.id);
    if (r.error) return err.textContent = traduire(r.error.message), false;
    await toutCharger(); return true;
  }
  m.el.querySelector('#btn-garder').addEventListener('click', async () => { if (await sauver(a.statut === 'repondu' ? 'repondu' : 'a_repondre')) { m.fermer(); allerA('avis'); toast('Avis enregistré'); } });
  m.el.querySelector('#btn-repondu').addEventListener('click', async () => { if (await sauver('repondu')) { m.fermer(); allerA('avis'); toast('Avis marqué comme répondu ✓'); } });
  m.el.querySelector('#btn-suppr-avis')?.addEventListener('click', async e => {
    const b = e.target;
    if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Confirmer la suppression'; return; }
    const { error } = await sb.from('macom_avis').delete().eq('id', a.id);
    if (error) return err.textContent = traduire(error.message);
    await toutCharger(); m.fermer(); allerA('avis');
  });
}

// ====================================================================== Idées de l'agent
function paques(an) {   // algorithme de Meeus
  const a = an % 19, b = Math.floor(an / 100), c = an % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(an, mois - 1, jour);
}
const nieme = (an, mois, jourSem, n) => { const d = new Date(an, mois, 1); d.setDate(1 + ((jourSem - d.getDay() + 7) % 7) + (n - 1) * 7); return d; };
const dernier = (an, mois, jourSem) => { const d = new Date(an, mois + 1, 0); d.setDate(d.getDate() - ((d.getDay() - jourSem + 7) % 7)); return d; };
function evenements(jours = 30) {
  const auj = new Date(); auj.setHours(0, 0, 0, 0);
  const liste = [];
  for (const an of [auj.getFullYear(), auj.getFullYear() + 1]) {
    const p = paques(an);
    liste.push(
      [new Date(an, 0, 6), 'Épiphanie : la galette des rois'], [new Date(an, 1, 2), 'Chandeleur : les crêpes'], [new Date(an, 1, 14), 'Saint-Valentin'],
      [new Date(an, 2, 20), 'Premier jour du printemps'], [p, 'Pâques'], [new Date(an, 4, 1), '1er mai'],
      [dernier(an, 4, 0), 'Fête des mères (à vérifier : décalée si Pentecôte)'], [nieme(an, 5, 0, 3), 'Fête des pères'], [new Date(an, 5, 21), 'Fête de la musique'],
      [new Date(an, 6, 14), '14 juillet'], [new Date(an, 8, 1), 'La rentrée'], [new Date(an, 9, 31), 'Halloween'],
      [nieme(an, 10, 4, 3), 'Sortie du Beaujolais nouveau (loi Évin : rester factuel)'], [new Date(an, 11, 8), 'Fête des Lumières à Lyon (autour du 8 décembre)'],
      [new Date(an, 11, 24), 'Réveillon de Noël'], [new Date(an, 11, 31), 'Saint-Sylvestre'],
    );
  }
  return liste.filter(([d]) => d >= auj && d < new Date(auj.getTime() + jours * 864e5)).sort((a, b) => a[0] - b[0]);
}
function saison(d = new Date()) { const m = d.getMonth(); return m < 2 || m === 11 ? 'hiver' : m < 5 ? 'printemps' : m < 8 ? 'été' : 'automne'; }
let idees = [];
function rendreIdees() {
  const ev = evenements(30);
  $('#evenements').innerHTML = `<b>À venir (30 jours)</b> · saison : ${saison()}<br>` + (ev.length ? ev.map(([d, t]) => `${dateCourte(d)} : ${echap(t)}`).join('<br>') : 'Pas de grande date dans le mois : parfait pour les coulisses et les nouveautés.');
  rendreListeIdees();
}
function rendreListeIdees() {
  $('#liste-idees').innerHTML = idees.map((x, i) => `<div class="idee">
    <div class="t">${echap(x.titre)}</div><p>${echap(x.idee)}</p>
    <div class="s">${echap(FORMATS[x.format] || 'Publication')} · ${(x.reseaux || []).map(r => RESEAUX[r]).filter(Boolean).join(', ')} · conseillé le ${x.date ? dateCourte(x.date + 'T12:00') : '—'}</div>
    ${x.photo ? `<p class="s">📷 ${echap(x.photo)}</p>` : ''}
    <div class="actions" style="justify-content:flex-start"><button class="btn" data-ajout-idee="${i}" ${x.ajoutee ? 'disabled' : ''}>${x.ajoutee ? 'Ajoutée ✓' : 'Ajouter au planning'}</button></div></div>`).join('');
  $$('[data-ajout-idee]').forEach(b => b.addEventListener('click', () => ajouterIdee(Number(b.dataset.ajoutIdee), b)));
}
$('#btn-idees').addEventListener('click', async () => {
  const b = $('#btn-idees'), err = $('#idees-erreur');
  err.textContent = ''; b.disabled = true; b.textContent = 'L\'agent réfléchit…';
  try {
    const auj = new Date();
    const recentes = pubs.filter(p => p.titre).slice(-15).map(p => p.titre).join(' ; ');
    const ev = evenements(16).map(([d, t]) => `${jourISO(d)} : ${t}`).join(' ; ');
    const n = Math.max(3, Math.min(8, Math.round((R.publications_semaine ?? 3) * 2)));
    const consigne = `${contexteMarque()}
Tu es le chargé de communication de ce commerce. Nous sommes le ${jourISO(auj)} (${saison(auj)}).
Dates à venir dans les 2 semaines : ${ev || 'aucune grande date'}.
Publications déjà faites ou prévues (à ne pas répéter) : ${recentes || 'aucune'}.
Propose ${n} idées de publications pour les 2 prochaines semaines, variées : plats et produits, coulisses et équipe, le quartier, les dates à venir, une story interactive (sondage, question).
${REGLES}
Réponds uniquement avec un tableau JSON de ${n} objets : {"titre": "court", "idee": "ce qu'on montre et le message, 1 à 2 phrases", "format": "post" | "story" | "reel", "reseaux": ["instagram","facebook","tiktok","google"], "date": "AAAA-MM-JJ", "photo": "conseil de prise de vue en une phrase"}.`;
    const rep = lireJSON(await demanderIA(consigne));
    idees = (Array.isArray(rep) ? rep : rep.idees || []).filter(x => x && x.titre).slice(0, 10).map(x => ({
      titre: String(x.titre).slice(0, 120), idee: String(x.idee || '').slice(0, 600), photo: String(x.photo || '').slice(0, 300),
      format: ['post', 'story', 'reel'].includes(x.format) ? x.format : 'post',
      reseaux: (Array.isArray(x.reseaux) ? x.reseaux : ['instagram']).filter(r => r in RESEAUX),
      date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : null,
    }));
    if (!idees.length) throw new Error('L\'agent n\'a rien proposé, réessaie.');
    rendreListeIdees();
  } catch (e) { err.textContent = e.message; }
  finally { b.disabled = false; b.textContent = '✦ Proposer d\'autres idées'; }
});
async function ajouterIdee(i, b) {
  const x = idees[i];
  const quand = x.date ? new Date(x.date + 'T11:00') : null;
  const { error } = await sb.from('macom_publications').insert({
    titre: x.titre, texte: x.idee + (x.photo ? `\n\n(Photo : ${x.photo})` : ''), format: x.format,
    reseaux: x.reseaux.length ? x.reseaux : ['instagram'], prevue_le: quand ? quand.toISOString() : null, statut: 'idee', source: 'agent',
  });
  if (error) return toast(traduire(error.message), true);
  x.ajoutee = true; b.disabled = true; b.textContent = 'Ajoutée ✓';
  await toutCharger(); toast('Ajoutée à tes idées : complète-la avec une photo');
}

// ====================================================================== Réglages
const CHAMPS = ['nom_commerce', 'type_commerce', 'ville', 'ton', 'a_eviter', 'publications_semaine', 'hashtags', 'lien_instagram', 'lien_tiktok', 'lien_facebook', 'lien_google_avis'];
function rendreReglages() {
  const f = $('#form-reglages');
  for (const c of CHAMPS) f[c].value = R[c] ?? '';
  const admin = peutValider();
  f.querySelectorAll('input, textarea, button').forEach(el => el.disabled = !admin);
  if (!admin && !f.querySelector('.note-droits')) f.insertAdjacentHTML('afterbegin', '<p class="small muted note-droits">Seul le gérant peut modifier les réglages.</p>');
  $('#bloc-deposants').hidden = !admin;
  if (admin) rendreDeposants();
}
async function rendreDeposants() {
  $('#adresse-depot').textContent = location.origin + location.pathname;
  let equipe;
  try { equipe = await rpc('macom_equipe'); } catch (e) { $('#liste-deposants').innerHTML = `<p class="erreur">${echap(e.message)}</p>`; return; }
  $('#liste-deposants').innerHTML = equipe.length ? equipe.map(x => {
    const resp = x.niveau === 'manager' || x.niveau === 'admin';
    return `<label class="deposant"><span><b>${echap(x.nom)}</b><small>${resp ? 'Responsable : accès complet à Ma Com\'' : !x.compte ? 'Pas encore de compte Schedule : crée-lui un identifiant dans Schedule' : x.deposant ? 'Peut déposer' : 'Ne peut pas déposer'}</small></span>
      <input type="checkbox" data-deposant="${x.id}" ${x.deposant ? 'checked' : ''} ${resp || !x.compte ? 'disabled' : ''}></label>`;
  }).join('') : '<p class="vide">Aucun salarié dans Schedule pour l\'instant.</p>';
  $$('[data-deposant]').forEach(c => c.addEventListener('change', async () => {
    try { await rpc('macom_autoriser_depot', { p_employe: c.dataset.deposant, p_oui: c.checked }); toast(c.checked ? 'Autorisé à déposer ✓' : 'Autorisation retirée'); }
    catch (e) { c.checked = !c.checked; toast(e.message, true); }
    rendreDeposants();
  }));
}
$('#form-reglages').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, maj = {};
  for (const c of CHAMPS) maj[c] = c === 'publications_semaine' ? Math.max(0, Math.min(21, parseInt(f[c].value, 10) || 0)) : f[c].value.trim();
  const { error } = await sb.from('macom_reglages').update(maj).eq('owner_id', moi.etablissement);
  if (error) return toast(traduire(error.message), true);
  await toutCharger(); toast('Réglages enregistrés ✓');
});

// ====================================================================== Photothèque
function vignette(x, classe = '') {
  return `<span class="vignette ${classe}" data-chemin="${echap(x.chemin)}" data-type="${x.type}">${x.type === 'video' ? '▶' : ''}</span>`;
}
const utilisations = x => pubs.filter(p => p.media_id === x.id).length;
function tuileMedia(x, choix = false) {
  const n = moi.role === 'deposant' ? 0 : utilisations(x), nouv = !x.vu || nouvellesVues.has(x.id);
  return `<button class="media" data-media="${x.id}" title="${echap(x.note || '')}">${vignette(x)}
    <span class="marques">${nouv && moi.role !== 'deposant' ? '<span class="nouv">Nouvelle</span>' : ''}${x.favori ? '<span>★</span>' : ''}${n ? `<span>Publiée${n > 1 ? ' ×' + n : ''}</span>` : ''}</span>
    ${x.type === 'video' ? '<span class="lecture">▶</span>' : ''}</button>`;
}
$('#filtres-photos').addEventListener('click', e => {
  const b = e.target.closest('[data-filtre]'); if (!b) return;
  filtrePhotos = b.dataset.filtre;
  $$('#filtres-photos .puce').forEach(x => x.classList.toggle('actif', x === b));
  rendrePhotos();
});
function rendrePhotos() {
  // Les photos encore « nouvelles » le restent pendant cette visite, puis sont marquées comme vues
  const pasVues = medias.filter(x => !x.vu);
  pasVues.forEach(x => { nouvellesVues.add(x.id); x.vu = true; });
  if (pasVues.length) sb.from('macom_medias').update({ vu: true }).in('id', pasVues.map(x => x.id)).then(() => {
    ['#pastille-photos', '#pastille-photos-bas'].forEach(s => $(s).hidden = true);
  });
  const liste = medias.filter(x => filtrePhotos === 'nouvelles' ? nouvellesVues.has(x.id) : filtrePhotos === 'favoris' ? x.favori
    : filtrePhotos === 'libres' ? !utilisations(x) : filtrePhotos === 'videos' ? x.type === 'video' : true);
  $('#grille-medias').innerHTML = liste.length ? liste.map(x => tuileMedia(x)).join('')
    : `<p class="vide">${medias.length ? 'Rien dans ce filtre.' : 'La photothèque est vide : touche « ＋ Déposer » pour ajouter un shooting.'}</p>`;
  $$('#grille-medias [data-media]').forEach(b => b.addEventListener('click', () => ficheMedia(medias.find(x => x.id === b.dataset.media))));
  remplirVignettes($('#grille-medias'));
}
function rendreDepot() {
  $('#bonjour-depot').textContent = `Bonjour ${String(moi.nom).split(' ')[0]}`;
  $('#grille-mes-depots').innerHTML = medias.length ? medias.map(x => tuileMedia(x)).join('') : '<p class="vide">Tu n\'as encore rien déposé.</p>';
  $$('#grille-mes-depots [data-media]').forEach(b => b.addEventListener('click', () => ficheMedia(medias.find(x => x.id === b.dataset.media))));
  remplirVignettes($('#grille-mes-depots'));
}
document.addEventListener('change', e => { if (e.target.matches('[data-depot]')) { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) deposer(fs); } });

// Dépôt de plusieurs photos ou vidéos d'un coup (un shooting entier)
function deposer(fichiers) {
  const ok = fichiers.filter(f => f.type.startsWith('image/') || f.type.startsWith('video/') || /\.(heic|jpe?g|png|webp|mp4|mov)$/i.test(f.name));
  const lourdes = ok.filter(f => f.type.startsWith('video/') && f.size > 50 * 1024 * 1024);
  const aEnvoyer = ok.filter(f => !lourdes.includes(f)).slice(0, 60);
  const apercus = aEnvoyer.slice(0, 20).map(f => f.type.startsWith('video/') ? '<video muted playsinline></video>' : '<img alt="">').join('');
  const gerant = moi.role !== 'deposant';
  const m = modale(`<form>
    <div class="titre-ligne"><h2>Déposer ${aEnvoyer.length} fichier${aEnvoyer.length > 1 ? 's' : ''}</h2><button type="button" class="btn ghost" data-fermer>Annuler</button></div>
    <div class="apercus-depot">${apercus}</div>
    ${lourdes.length ? `<p class="erreur">${lourdes.length} vidéo${lourdes.length > 1 ? 's' : ''} de plus de 50 Mo mise${lourdes.length > 1 ? 's' : ''} de côté : raccourcis-la ou envoie-la en « HD » plutôt qu'en « 4K ».</p>` : ''}
    ${ok.length > 60 ? '<p class="erreur">60 fichiers au plus par dépôt : dépose le reste ensuite.</p>' : ''}
    <label>Une note pour les retrouver <small>(facultatif)</small><input name="note" maxlength="300" placeholder="Ex. : shooting de décembre, croque truffe, terrasse…"></label>
    <label class="case"><input type="checkbox" name="personnes"> On reconnaît des personnes sur certaines photos ou vidéos</label>
    <label class="case" id="dp-accord" hidden><input type="checkbox" name="personnes_accord"> Chaque personne reconnaissable est d'accord pour apparaître sur les réseaux du Bistrot (droit à l'image)</label>
    <label class="case"><input type="checkbox" name="cession"> ${gerant
      ? 'Le Bistrot a le droit d\'utiliser ces photos et vidéos sur ses réseaux (je les ai prises, ou le photographe nous a cédé ses droits).'
      : `J'ai pris ces photos et vidéos moi-même et j'autorise ${echap(R.nom_commerce || 'Le Bistrot')} à les utiliser gratuitement sur ses réseaux et son site, pour sa communication. Je peux demander leur retrait à tout moment.`}</label>
    <div class="progression" hidden><div></div></div>
    <p class="small muted" id="dp-etat"></p>
    <p class="erreur" id="dp-err"></p>
    <div class="actions"><button class="btn primary grand" id="dp-ok" ${aEnvoyer.length ? '' : 'disabled'}>Déposer</button></div></form>`);
  const f = m.el.querySelector('form');
  m.el.querySelectorAll('.apercus-depot > *').forEach((el, i) => { el.src = URL.createObjectURL(aEnvoyer[i]); });
  f.personnes.addEventListener('change', () => { m.el.querySelector('#dp-accord').hidden = !f.personnes.checked; });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const err = m.el.querySelector('#dp-err'); err.textContent = '';
    if (f.personnes.checked && !f.personnes_accord.checked) return err.textContent = 'Sans l\'accord des personnes reconnaissables, on ne dépose pas (droit à l\'image).';
    if (!f.cession.checked) return err.textContent = 'Coche l\'autorisation d\'utiliser les photos pour pouvoir les déposer.';
    m.el.querySelector('#dp-ok').disabled = true;
    const barre = m.el.querySelector('.progression'); barre.hidden = false;
    const dossier = gerant ? `${moi.etablissement}/phototheque` : `${moi.etablissement}/depots/${moi.uid}`;
    let faits = 0, rates = 0;
    for (const fi of aEnvoyer) {
      m.el.querySelector('#dp-etat').textContent = `Envoi ${faits + rates + 1} sur ${aEnvoyer.length}…`;
      try {
        const video = fi.type.startsWith('video/') || /\.(mp4|mov)$/i.test(fi.name);
        let blob = fi, type = fi.type || 'video/mp4', ext = (fi.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!video) { blob = (await preparerPhoto(fi, 'original', false, 2048)).blob; type = 'image/jpeg'; ext = 'jpg'; }
        if (video && ext === 'mov') type = 'video/quicktime';
        const chemin = `${dossier}/${crypto.randomUUID()}.${ext}`;
        const up = await sb.storage.from(BUCKET).upload(chemin, blob, { contentType: type, upsert: false });
        if (up.error) throw up.error;
        const ins = await sb.from('macom_medias').insert({ chemin, type: video ? 'video' : 'image', note: f.note.value.trim(),
          personnes: f.personnes.checked, personnes_accord: f.personnes.checked && f.personnes_accord.checked, cession_droits: true,
          owner_id: moi.etablissement, depose_par: moi.uid });
        if (ins.error) { await sb.storage.from(BUCKET).remove([chemin]); throw ins.error; }
        faits++;
      } catch { rates++; }
      barre.firstElementChild.style.width = Math.round((faits + rates) / aEnvoyer.length * 100) + '%';
    }
    await toutCharger();
    m.fermer(); allerA(gerant ? 'photos' : 'depot');
    toast(rates ? `${faits} déposé${faits > 1 ? 's' : ''}, ${rates} en échec (réessaie)` : `${faits} fichier${faits > 1 ? 's' : ''} déposé${faits > 1 ? 's' : ''} ✓${gerant ? '' : ' Merci !'}`, !!rates);
  });
}

// Fiche d'une photo ou d'une vidéo
async function ficheMedia(x) {
  if (!x) return;
  const u = await urlMedia(x.chemin);
  const gerant = moi.role !== 'deposant', n = gerant ? utilisations(x) : 0;
  const m = modale(`<div class="titre-ligne"><h2>${x.type === 'video' ? 'Vidéo' : 'Photo'}</h2><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    ${x.type === 'video' ? `<video class="grand-media" src="${u}" controls playsinline></video>` : `<img class="grand-media" src="${u}" alt="">`}
    <p class="small muted" style="margin-top:.6rem">Déposée par <b>${echap(x.depose_par_nom || '—')}</b> le ${new Date(x.cree_le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
      ${x.note ? `<br>« ${echap(x.note)} »` : ''}${x.personnes ? '<br>Personnes reconnaissables : accord confirmé au dépôt.' : ''}${n ? `<br>Utilisée dans ${n} publication${n > 1 ? 's' : ''}.` : ''}</p>
    <p class="erreur" id="fm-err"></p>
    <div class="actions">
      <button class="btn danger" id="fm-suppr">Supprimer</button>
      ${gerant ? `<button class="btn" id="fm-favori">${x.favori ? '★ Retirer des favoris' : '☆ Favori'}</button>
      <a class="btn" href="${u}" download>Télécharger</a>
      ${x.type === 'video' ? '' : '<button class="btn studio-b" id="fm-studio">✨ Retoucher au studio</button>'}
      <button class="btn primary" id="fm-publier">Publier avec ${x.type === 'video' ? 'cette vidéo' : 'cette photo'}</button>` : ''}
    </div>`);
  m.el.querySelector('#fm-studio')?.addEventListener('click', async () => {
    const b = await fetch(u).then(r => r.ok ? r.blob() : null).catch(() => null);
    if (!b) return m.el.querySelector('#fm-err').textContent = 'Photo illisible, réessaie.';
    m.fermer(); studioLibre(new File([b], 'photo.jpg', { type: b.type || 'image/jpeg' }), x);
  });
  m.el.querySelector('#fm-publier')?.addEventListener('click', () => { m.fermer(); editeur(null, x); });
  m.el.querySelector('#fm-favori')?.addEventListener('click', async () => {
    const { error } = await sb.from('macom_medias').update({ favori: !x.favori }).eq('id', x.id);
    if (error) return m.el.querySelector('#fm-err').textContent = traduire(error.message);
    x.favori = !x.favori; m.fermer(); rendrePhotos();
  });
  m.el.querySelector('#fm-suppr').addEventListener('click', async e => {
    const b = e.target, err = m.el.querySelector('#fm-err');
    if (pubs.some(p => p.media_chemin === x.chemin && p.statut !== 'publiee')) return err.textContent = 'Cette vidéo est prévue dans une publication : change d\'abord la vidéo de la publication.';
    if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Confirmer la suppression'; return; }
    const { error } = await sb.from('macom_medias').delete().eq('id', x.id);
    if (error) return err.textContent = traduire(error.message);
    if (!pubs.some(p => p.media_chemin === x.chemin)) await sb.storage.from(BUCKET).remove([x.chemin]);
    await toutCharger(); m.fermer(); allerA(vue); toast('Supprimée');
  });
}

// Choisir une photo ou une vidéo de la photothèque (depuis l'éditeur)
function choisirDansPhototheque() {
  return new Promise(ok => {
    const m = modale(`<div class="titre-ligne"><h2>Photothèque</h2><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
      <div class="puces"><button class="puce actif" data-f="toutes">Toutes</button><button class="puce" data-f="favoris">★ Favoris</button><button class="puce" data-f="libres">Pas encore publiées</button></div>
      <div class="grille-medias" id="pick"></div>`, 'large');
    let filtre = 'toutes';
    const rendre = () => {
      const l = medias.filter(x => filtre === 'favoris' ? x.favori : filtre === 'libres' ? !utilisations(x) : true);
      m.el.querySelector('#pick').innerHTML = l.length ? l.map(x => tuileMedia(x)).join('') : '<p class="vide">Rien ici.</p>';
      m.el.querySelectorAll('#pick [data-media]').forEach(b => b.addEventListener('click', () => { m.fermer(); ok(medias.find(x => x.id === b.dataset.media)); }));
      remplirVignettes(m.el);
    };
    m.el.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filtre = b.dataset.f; m.el.querySelectorAll('[data-f]').forEach(c => c.classList.toggle('actif', c === b)); rendre(); }));
    m.el.parentElement.addEventListener('click', e => { if (e.target === m.el.parentElement || e.target.closest('[data-fermer]')) ok(null); });
    rendre();
  });
}

// ====================================================================== Démarrage
if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') ecran('#ecran-login'); });
demarrer();
