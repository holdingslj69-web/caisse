// Une seule livraison : photo du bon, étiquettes à la chaîne, une température par type de frais. L'équipe a fini en touchant « C'est reçu ».
// Ensuite l'assistant lit les photos, quelqu'un vérifie, et tout part au registre d'Hygiène, dans Brigade et dans Documents (supabase/hygiene_v6.sql).
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire, esc, toast } from '../js/outils.js';
import { deposer, adresses, remplirPhotos } from './fichiers.js';
import { FAMILLES } from './photos.js';
import { memo } from '../js/memo.js';

const TEMPS = { poisson: ['Poisson, viande hachée', 2, 2], viande: ['Viande, crème, frais', 4, 4], congele: ['Surgelés', -18, -15] };
const nombre = v => { const x = parseFloat(String(v ?? '').replace(',', '.').replace(/[−–]/, '-')); return Number.isFinite(x) ? x : null; };
const heure = d => new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const vide = () => ({ bon: [], photos: [], sansBon: false, rienFrais: false, t: {}, fournisseur: '' });
let saisie = vide();
const envoyes = new WeakMap();          // photo déjà partie : pas renvoyée si on réessaie
const enMemoire = new Map(), lus = new Map();   // photos et lectures gardées tant que l'appli est ouverte
let ouverte = null;
export const ouvrirLivraison = id => { ouverte = id; };

export function vueLivraison(el, ctx) {
  const v = ouverte && ctx.D.livraisons.find(x => x.id === ouverte && x.statut === 'a_verifier');
  if (v) return verifier(el, v, ctx);
  ouverte = null; recevoir(el, ctx);
}

// ---------------------------------------------------------------- 1. Le livreur est là : des photos, des températures, c'est tout
function recevoir(el, { D, moi, recharger, allerA }) {
  const attente = D.livraisons.filter(x => x.statut === 'a_verifier');
  const minis = (l, k) => l.map((p, i) => `<span class="ph-mini"><img src="${p.u}" alt="Photo ${i + 1}"><button type="button" data-ote="${k}" data-i="${i}" aria-label="Retirer la photo ${i + 1}">✕</button></span>`).join('');
  const prendre = (k, texte, aide) => `<label class="ph-prendre${saisie[k].length ? ' petite' : ''}"><b>${saisie[k].length ? '＋ ' + (k === 'bon' ? 'Autre page' : 'Suivante') : texte}</b>${saisie[k].length ? '' : `<small>${aide}</small>`}<input type="file" accept="image/*" capture="environment" data-photo="${k}" hidden></label>`;
  const dessiner = () => {
    el.innerHTML = `<h2>Livraison</h2>
      ${attente.map(x => `<button class="liv-attente" data-verifier="${x.id}"><span><b>Livraison à vérifier</b><small>${esc(heure(x.recu_le))} · ${x.photos.length} photo${x.photos.length > 1 ? 's' : ''} · par ${esc(x.par_nom || '—')}</small></span><i>›</i></button>`).join('')}
      <form id="form-liv" novalidate>
        <section class="carte liv-etape"><h3><i>1</i>Le bon de livraison</h3>
          ${saisie.sansBon ? `<label>Fournisseur<input name="fournisseur" maxlength="120" list="liv-fournisseurs" value="${esc(saisie.fournisseur)}" placeholder="Ex. : Pomona"></label><button type="button" class="lien" data-bon="oui">J'ai un bon</button>
            <datalist id="liv-fournisseurs">${[...new Set(D.lots.map(l => l.fournisseur).filter(Boolean))].map(f => `<option value="${esc(f)}">`).join('')}</datalist>`
    : `<div class="ph-prises">${minis(saisie.bon, 'bon')}${saisie.bon.length < 6 ? prendre('bon', 'Photo du bon', 'La page entière, bien à plat') : ''}</div>${saisie.bon.length ? '' : '<button type="button" class="lien" data-bon="non">Pas de bon</button>'}`}</section>
        <section class="carte liv-etape" id="liv-etiq"><h3><i>2</i>Les étiquettes, à la suite</h3>
          <div class="ph-prises">${minis(saisie.photos, 'photos')}${saisie.photos.length < 60 ? prendre('photos', 'Photo des étiquettes', 'Lot et date bien lisibles. Plusieurs produits par photo si c\'est net') : ''}</div>
          <label class="lien liv-choisir">Choisir dans mes photos<input type="file" accept="image/*" multiple data-photo="photos" hidden></label></section>
        <section class="carte liv-etape" id="liv-temps"><h3><i>3</i>La température${memo('temp_reception')}</h3>
          ${saisie.rienFrais ? '' : `<div class="liv-temps">${Object.entries(TEMPS).map(([k, [n, m]]) => `<label><span>${n}<small>${String(m).replace('-', '−')} °C au plus</small></span><input name="t-${k}" inputmode="text" autocomplete="off" placeholder="°C" value="${esc(saisie.t[k] ?? '')}"></label>`).join('')}</div><p class="small muted">Un produit de chaque suffit. Laisse vide ce qui n'a pas été livré.</p><p class="erreur" id="liv-chaud" role="alert" hidden></p>`}
          <label class="check"><input type="checkbox" name="rien" ${saisie.rienFrais ? 'checked' : ''}> Rien de frais ni de surgelé</label></section>
        <button class="btn primary grand" id="liv-ok">C'est reçu</button></form>
      <button class="lien" data-aller="reception">Un seul produit, à la main</button>`;
    const f = el.querySelector('form');
    el.querySelectorAll('[data-photo]').forEach(i => i.onchange = () => {
      const k = i.dataset.photo, l = [...i.files].filter(x => x.type.startsWith('image/')); if (!l.length) return toast('Choisis une photo.', 'err');
      saisie[k].push(...l.slice(0, (k === 'bon' ? 6 : 60) - saisie[k].length).map(x => ({ f: x, u: URL.createObjectURL(x) }))); dessiner();
    });
    el.querySelectorAll('[data-ote]').forEach(b => b.onclick = () => { URL.revokeObjectURL(saisie[b.dataset.ote].splice(Number(b.dataset.i), 1)[0].u); dessiner(); });
    el.querySelectorAll('[data-bon]').forEach(b => b.onclick = () => { saisie.sansBon = b.dataset.bon === 'non'; dessiner(); });
    el.querySelectorAll('[data-verifier]').forEach(b => b.onclick = () => { ouverte = b.dataset.verifier; allerA('livraison'); });
    const chaud = () => { const p = el.querySelector('#liv-chaud'); if (!p) return; const l = Object.entries(TEMPS).filter(([k, x]) => (k === 'congele' && nombre(saisie.t[k]) > 9 ? -nombre(saisie.t[k]) : nombre(saisie.t[k]) ?? -99) > x[2]).map(([, x]) => x[0].toLowerCase()); p.hidden = !l.length; p.textContent = l.length ? `Trop chaud (${l.join(' ; ')}) : refuse ces produits, ou préviens ton responsable.` : ''; };
    f.oninput = e => { const n = e.target.name; if (n === 'fournisseur') saisie.fournisseur = e.target.value; else if (n === 'rien') { saisie.rienFrais = e.target.checked; dessiner(); } else if (n?.startsWith('t-')) { saisie.t[n.slice(2)] = e.target.value; chaud(); } };
    chaud();
    f.onsubmit = async e => {
      e.preventDefault();
      const manque = (id, m) => { const z = el.querySelector(id); z.classList.add('manque'); z.scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(m, 'err'); };
      if (!saisie.photos.length) return manque('#liv-etiq', 'Prends les étiquettes en photo.');
      const temperatures = {};
      if (!saisie.rienFrais) for (const k of Object.keys(TEMPS)) { const s = String(saisie.t[k] ?? '').trim(); if (!s) continue; let x = nombre(s); if (x == null || x < -40 || x > 100) return manque('#liv-temps', 'Température illisible : ' + s); if (k === 'congele' && x > 9) x = -x; temperatures[k] = x; }   // « 18 » tapé pour un surgelé = −18
      if (!saisie.rienFrais && !Object.keys(temperatures).length) return manque('#liv-temps', 'Note une température, ou coche « Rien de frais ».');
      const ok = el.querySelector('#liv-ok'); ok.disabled = true;
      try {
        const tout = [...(saisie.sansBon ? [] : saisie.bon), ...saisie.photos]; const file = tout.filter(p => !envoyes.has(p.f)); let n = tout.length - file.length;
        const dire = () => { ok.textContent = `Envoi des photos… ${n} sur ${tout.length}`; };
        const ouvrier = async () => { while (file.length) { const p = file.shift(), c = await deposer(moi.etablissement, 'lots', p.f); envoyes.set(p.f, c); enMemoire.set(c, p.f); n++; dire(); } };
        dire(); await Promise.all([ouvrier(), ouvrier(), ouvrier()]);
        const { data, error } = await sb.from('hyg_livraisons').insert({ fournisseur: saisie.sansBon ? saisie.fournisseur.trim() : '', bon: (saisie.sansBon ? [] : saisie.bon).map(p => envoyes.get(p.f)), photos: saisie.photos.map(p => envoyes.get(p.f)), temperatures }).select('id').single();
        if (error) throw new Error(traduire(error.message));
        [...saisie.bon, ...saisie.photos].forEach(p => URL.revokeObjectURL(p.u)); saisie = vide();
        if (moi.regler) { ouverte = data.id; await recharger(); } else { toast('Livraison notée. Tu peux ranger les produits.'); await recharger(); allerA('accueil'); }
      } catch (x) { ok.disabled = false; ok.textContent = 'C\'est reçu'; toast(x.message || 'L\'envoi n\'est pas parti : réessaie.', 'err'); }
    };
  };
  dessiner();
}

// ---------------------------------------------------------------- 2. Lecture des photos par l'assistant
async function pourLecture(chemin) {
  let f = enMemoire.get(chemin);
  if (!f) { const u = (await adresses([chemin]))(chemin); const r = await fetch(u); if (!r.ok) throw new Error('Photo introuvable.'); f = await r.blob(); }
  const i = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 1600 / Math.max(i.width, i.height)), c = document.createElement('canvas');
  c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
  return { type: 'image/jpeg', data: c.toDataURL('image/jpeg', .82).split(',')[1] };
}
async function demander(prompt, chemins) {
  const images = await Promise.all(chemins.map(pourLecture)), jeton = (await sb.auth.getSession()).data.session?.access_token;
  const r = await fetch(CONFIG.iaUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${jeton}` }, body: JSON.stringify({ prompt, images }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.erreur || 'Lecture impossible pour le moment.');
  const s = String(j.texte || ''), a = s.indexOf('{'), b = s.lastIndexOf('}'); return JSON.parse(s.slice(a, b + 1));
}
const jourOk = s => /^20\d\d-\d\d-\d\d$/.test(s || '') && !Number.isNaN(Date.parse(s)) ? s : '';
const texte = (x, n) => (x == null ? '' : String(x)).trim().slice(0, n);
export async function lire(v) {
  const r = { fournisseur: v.fournisseur || '', numero: '', date: '', lignes: [], produits: [], ratees: 0, erreur: '' };
  const bon = !v.bon.length ? null : demander(`Voici ${v.bon.length > 1 ? 'les pages d\'un' : 'un'} bon de livraison d'un fournisseur pour un restaurant. Réponds uniquement avec un objet JSON : {"fournisseur":"nom du fournisseur","numero":"n° du bon ou vide","date":"AAAA-MM-JJ ou vide","lignes":[{"produit":"nom en français","qte":nombre,"unite":"kg|L|pièce","prix":nombre ou null}]}
"qte" = quantité livrée ramenée en kg, en litres ou en pièces (2 colis de 5 kg → 10 kg ; 6 bouteilles de 75 cl → 6 pièces). "prix" = prix HT pour une seule unité, null s'il n'est pas écrit. N'invente rien.`, v.bon).then(j => {
    r.fournisseur = texte(j.fournisseur, 120) || r.fournisseur; r.numero = texte(j.numero, 80); r.date = jourOk(j.date);
    r.lignes = (Array.isArray(j.lignes) ? j.lignes : []).map(x => ({ p: texte(x?.produit, 120), qb: nombre(x?.qte), u: /^l/i.test(x?.unite || '') ? 'L' : /^kg/i.test(x?.unite || '') ? 'kg' : 'pièce', prix: nombre(x?.prix) })).filter(x => x.p && x.qb > 0);
  }).catch(x => { r.bonRate = true; r.erreur ||= x.message; });
  const lots = [];
  for (let i = 0; i < v.photos.length; i += 3) {
    const p = v.photos.slice(i, i + 3);
    lots.push(() => demander(`Voici ${p.length} photo${p.length > 1 ? 's' : ''} d'étiquettes de produits alimentaires livrés à un restaurant. Pour chaque étiquette visible, réponds uniquement avec un objet JSON : {"etiquettes":[{"photo":numéro de la photo, de 1 à ${p.length},"produit":"nom du produit en français","lot":"numéro de lot écrit, ou vide","date":"date limite (DLC ou DDM) AAAA-MM-JJ, ou vide","type":"poisson|hachee|abats|plat|viande|cremerie|autre_frais|congele|autre"}]}
"type" : poisson = poisson et fruits de mer frais ; hachee = viande hachée ; plat = plat préparé frais ; viande = viande, volaille, charcuterie ; cremerie = lait, crème, beurre, fromage ; autre_frais = autre produit frais, légumes ; congele = surgelé ; autre = épicerie, boisson. Ne confonds pas la date d'emballage ou d'abattage avec la date limite. Si un numéro ou une date n'est pas lisible, laisse vide : n'invente rien.`, p).then(j => {
      const e = (Array.isArray(j.etiquettes) ? j.etiquettes : []).map(x => ({ produit: texte(x?.produit, 120), lot: texte(x?.lot, 60), dlc: jourOk(x?.date), famille: FAMILLES[x?.type] ? x.type : '', photo: p[Math.min(p.length, Math.max(1, Math.round(nombre(x?.photo)) || 1)) - 1], rang: i, refuse: false }));
      r.produits.push(...e, ...p.filter(c => !e.some(x => x.photo === c)).map(c => ({ produit: '', lot: '', dlc: '', famille: '', photo: c, rang: i, refuse: false })));
    }).catch(x => { r.ratees += p.length; r.erreur ||= x.message; r.produits.push(...p.map(c => ({ produit: '', lot: '', dlc: '', famille: '', photo: c, rang: i, refuse: false }))); }));
  }
  const suite = async () => { while (lots.length) await lots.shift()(); };
  await Promise.all([bon, suite(), suite()]);
  r.produits.sort((a, b) => v.photos.indexOf(a.photo) - v.photos.indexOf(b.photo));
  return r;
}

// ---------------------------------------------------------------- 3. Vérifier, puis « Tout est bon »
async function verifier(el, v, { moi, recharger, allerA }) {
  const fini = () => { ouverte = null; };
  let r = lus.get(v.id);
  const tete = `<h2>Vérifier la livraison</h2><p class="muted">Reçue ${esc(heure(v.recu_le))} par ${esc(v.par_nom || '—')}</p>`;
  if (!r) {
    if (moi.regler) { el.innerHTML = `${tete}<div class="carte liv-lit"><div class="spinner"></div><p><b>L'assistant lit les photos…</b><br><small>Tu peux partir : la livraison t'attend ici.</small></p></div>`; r = await lire(v); if (!el.isConnected || !el.querySelector('.liv-lit')) { lus.set(v.id, r); return; } }
    else r = { fournisseur: v.fournisseur || '', numero: '', date: '', lignes: [], ratees: 0, produits: v.photos.map(c => ({ produit: '', lot: '', dlc: '', famille: '', photo: c, refuse: false })) };
    lus.set(v.id, r);
  }
  const auj = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date(v.recu_le));
  const opt = f => `<option value="">Épicerie, boisson, autre</option>${Object.entries(FAMILLES).map(([k, x]) => `<option value="${k}" ${f === k ? 'selected' : ''}>${x[0]}</option>`).join('')}`;
  const temps = Object.entries(v.temperatures || {}).map(([k, t]) => `<span class="${t > TEMPS[k][2] ? 'ko' : ''}">${TEMPS[k][0]} : ${String(t).replace('.', ',').replace('-', '−')} °C</span>`).join(' · ');
  const dessiner = () => {
    el.innerHTML = `${tete}
      ${r.ratees || r.bonRate ? `<div class="alerte-douce"><b>${r.ratees ? `${r.ratees} photo${r.ratees > 1 ? 's' : ''} non lue${r.ratees > 1 ? 's' : ''}` : 'Le bon n\'a pas pu être lu'}.</b> ${esc(r.erreur)} <button type="button" class="lien" data-relire>Relire les photos</button> ou complète à la main.</div>` : ''}
      <form id="form-verif" novalidate>
        <div class="carte"><div class="deux"><label>Fournisseur<input name="fournisseur" maxlength="120" value="${esc(r.fournisseur)}"></label><label>N° du bon<input name="numero" maxlength="80" value="${esc(r.numero)}"></label></div>
          ${temps ? `<p class="small">${temps}</p>` : ''}
          ${r.lignes.length ? `<details><summary>${r.lignes.length} ligne${r.lignes.length > 1 ? 's' : ''} sur le bon, pour Brigade</summary><ul class="liv-lignes">${r.lignes.map(l => `<li><span>${esc(l.p)}</span><b>${String(l.qb).replace('.', ',')} ${l.u}</b></li>`).join('')}</ul></details>` : v.bon.length ? '<p class="small muted">Aucune ligne lue sur le bon : tu pourras le scanner dans Brigade.</p>' : ''}</div>
        <h3>${r.produits.length} produit${r.produits.length > 1 ? 's' : ''} : compare avec la photo</h3>
        ${r.produits.map((p, i) => { const passe = p.dlc && p.dlc < auj; return `<div class="carte liv-produit ${p.refuse || passe ? 'ko' : ''}" data-i="${i}"><button type="button" class="ph-mini ph-img" data-grand="${esc(p.photo)}" aria-label="Agrandir la photo"><img data-chemin="${esc(p.photo)}" alt=""></button>
          <div><label>Produit<input name="produit" maxlength="120" value="${esc(p.produit)}" placeholder="Pas lu : écris-le"></label>
          <div class="deux"><label>N° de lot<input name="lot" maxlength="60" value="${esc(p.lot)}" placeholder="Pas lu"></label><label>Date limite<input name="dlc" type="date" value="${p.dlc}"></label></div>
          <label>Type<select name="famille">${opt(p.famille)}</select></label>${passe ? '<p class="erreur">Date déjà dépassée : à refuser, ou à corriger.</p>' : ''}
          <div class="liv-bas"><label class="check"><input type="checkbox" name="refuse" ${p.refuse ? 'checked' : ''}> Refusé</label><button type="button" class="lien" data-plus>＋ Un autre sur cette photo</button>${r.produits.filter(x => x.photo === p.photo).length > 1 ? '<button type="button" class="lien" data-moins>Retirer</button>' : ''}</div></div></div>`; }).join('')}
        <button class="btn primary grand" id="verif-ok">Tout est bon</button></form>
      <button type="button" class="lien" data-tard>Plus tard</button>`;
    remplirPhotos(el).catch(() => {});
    const f = el.querySelector('form');
    f.oninput = e => { const n = e.target.name, z = e.target.closest('[data-i]'); if (!z) { r[n] = e.target.value; return; } const p = r.produits[z.dataset.i]; if (n === 'refuse') { p.refuse = e.target.checked; z.classList.toggle('ko', p.refuse); } else p[n] = e.target.value; };
    f.onchange = e => { if (e.target.name === 'dlc') { const y = scrollY; dessiner(); scrollTo(0, y); } };
    el.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return; const i = Number(b.closest('[data-i]')?.dataset.i);
      if (b.dataset.grand) return grand(b.dataset.grand);
      if ('plus' in b.dataset) { r.produits.splice(i + 1, 0, { produit: '', lot: '', dlc: '', famille: r.produits[i].famille, photo: r.produits[i].photo, refuse: false }); const y = scrollY; dessiner(); scrollTo(0, y); }
      if ('moins' in b.dataset) { r.produits.splice(i, 1); const y = scrollY; dessiner(); scrollTo(0, y); }
      if ('relire' in b.dataset) { lus.delete(v.id); el.onclick = null; verifier(el, v, { moi, recharger, allerA }); }
      if ('tard' in b.dataset) { fini(); el.onclick = null; allerA('accueil'); }
    };
    f.onsubmit = async e => {
      e.preventDefault(); const ok = el.querySelector('#verif-ok');
      const i = r.produits.findIndex(p => !p.produit.trim()); if (i >= 0) { const z = el.querySelector(`[data-i="${i}"] [name=produit]`); z.focus(); z.scrollIntoView({ behavior: 'smooth', block: 'center' }); return toast('Il manque le nom d\'un produit.', 'err'); }
      ok.disabled = true; ok.textContent = 'Rangement…';
      try {
        const x = await rpc('hyg_livraison_valider', { p_id: v.id, p: { fournisseur: r.fournisseur, numero: r.numero, date: r.date, lignes: r.lignes, produits: r.produits.map(({ rang, ...p }) => p) } });
        lus.delete(v.id); fini(); el.onclick = null;
        toast(x.ecarts ? `Rangé. ${x.ecarts} produit${x.ecarts > 1 ? 's' : ''} non conforme${x.ecarts > 1 ? 's' : ''} : dis ce que tu as fait.` : `Rangé : ${x.produits ?? r.produits.length} produit${r.produits.length > 1 ? 's' : ''}${x.brigade ? ', et le bon est dans Brigade' : ''}.`, x.ecarts ? 'err' : '');
        await recharger(); allerA(x.ecarts ? 'nc' : 'accueil');
      } catch (x) { ok.disabled = false; ok.textContent = 'Tout est bon'; toast(x.message, 'err'); }
    };
  };
  dessiner();
}
async function grand(chemin) {
  const d = document.createElement('dialog'); d.className = 'liv-grand'; d.innerHTML = `<img alt="Photo de l'étiquette" src="${esc((await adresses([chemin]))(chemin))}"><button class="btn">Fermer</button>`; d.onclick = () => d.close(); d.onclose = () => d.remove(); document.body.appendChild(d); d.showModal();
}

// ---------------------------------------------------------------- 4. Le bon se range dans Documents (premier appareil qui y a accès, sans rien demander)
const enCours = new Set();
export async function rangerBons(D) {
  const l = D.livraisons.filter(v => !enCours.has(v.id) && v.statut === 'faite' && v.bon.length && !v.bon_range).slice(0, 3); if (!l.length) return;
  l.forEach(v => enCours.add(v.id));
  try {
    const { gedClasser } = await import('../js/ged.js'), u = await adresses(l.flatMap(v => v.bon));
    for (const v of l) {
      for (const [i, c] of v.bon.entries()) { const b = await (await fetch(u(c))).blob(); await gedClasser(new File([b], `bon-de-livraison-${i + 1}.${c.split('.').pop()}`, { type: b.type }), { type: 'bl', fournisseur: v.fournisseur, date_doc: v.recu_le.slice(0, 10), numero: v.numero }); }
      await rpc('hyg_livraison_rangee', { p_id: v.id }); v.bon_range = true;
    }
  } catch { /* pas d'accès à Documents ou pas de réseau : un autre appareil le fera */ }
}
