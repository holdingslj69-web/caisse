// Boutique du site : vins à emporter et traiteur, payés en ligne (Stripe), retirés sur place.
// Le prix, le stock et le total sont toujours vérifiés par la base (boutique_commander) ; le navigateur ne fait qu'afficher.
import { CONFIG } from '../js/config.js';
import { esc, para, imageSure, ALLERGENES, JOURS } from './rendu.js';

const eur = n => Number(n).toFixed(2).replace('.', ',') + ' €';
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const FONCTION = `${CONFIG.supabaseUrl}/functions/v1/boutique-paiement`;
const COULEURS = { rouge: 'Rouge', blanc: 'Blanc', rose: 'Rosé', petillant: 'Pétillant', autre: '' };

export async function brancherBoutique(racine, donnees, o) {
  const zones = racine.querySelectorAll('[data-boutique]');
  const params = new URLSearchParams(location.search);
  if (!o.apercu && params.get('abandon')) {
    fetch(FONCTION, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
      body: JSON.stringify({ action: 'abandon', commande: params.get('id'), jeton: params.get('abandon') }) }).catch(() => {});
    history.replaceState(null, '', location.pathname + '#boutique');
  }
  if (!o.apercu && params.get('commande')) afficherSuivi(params.get('commande'), o);
  if (!zones.length) return;
  let cat = donnees.boutique;
  if (!cat && !o.apercu) { try { cat = await o.rpc('boutique_catalogue', { p_lien: o.lien }); } catch { cat = null; } }
  zones.forEach(z => dessinerBoutique(z, cat, donnees, o));
}

function dessinerBoutique(zone, cat, donnees, o) {
  if (!cat?.ouverte) {
    zone.innerHTML = `<p class="centre muted">${o.apercu ? 'Boutique fermée : cochez « Vins » ou « Traiteur » dans l\'onglet Boutique de l\'espace réservé.' : 'La boutique en ligne ouvre bientôt.'}</p>`;
    return;
  }
  const cle = 'panier-' + o.lien;
  let panier = {};
  try { panier = JSON.parse(sessionStorage.getItem(cle) || '{}'); } catch { panier = {}; }
  const produits = cat.produits || [];
  const parId = Object.fromEntries(produits.map(p => [p.id, p]));
  Object.keys(panier).forEach(k => { if (!parId[k]) delete panier[k]; });
  const cats = [cat.vin && produits.some(p => p.categorie === 'vin') && ['vin', 'Vins à emporter'], cat.traiteur && produits.some(p => p.categorie === 'traiteur') && ['traiteur', 'Traiteur']].filter(Boolean);
  let onglet = cats[0]?.[0];
  const sauver = () => { try { sessionStorage.setItem(cle, JSON.stringify(panier)); } catch { /* navigation privée */ } };

  function rendre() {
    const liste = produits.filter(p => p.categorie === onglet);
    const nb = Object.values(panier).reduce((t, q) => t + q, 0);
    const total = Object.entries(panier).reduce((t, [k, q]) => t + parId[k].prix * q, 0);
    zone.innerHTML = `${cat.message ? `<p class="centre">${esc(cat.message)}</p>` : ''}
      ${cats.length > 1 ? `<div class="onglets-b">${cats.map(([k, n]) => `<button class="${k === onglet ? 'actif' : ''}" data-onglet="${k}">${n}</button>`).join('')}</div>` : ''}
      ${!cats.length ? '<p class="centre muted">Aucun produit en vente pour le moment.</p>' : ''}
      <div class="produits">${liste.map(p => {
        const q = panier[p.id] || 0, v = p.vin || {};
        const details = p.categorie === 'vin' ? [COULEURS[v.couleur], v.appellation, v.millesime, v.contenance].filter(Boolean).join(' · ') : '';
        return `<article class="produit">${imageSure(p.photo) ? `<img src="${esc(imageSure(p.photo))}" alt="" loading="lazy">` : `<div class="produit-sans">${p.categorie === 'vin' ? '🍷' : '🥘'}</div>`}
          <div class="produit-txt"><h3>${esc(p.nom)}</h3>${details ? `<p class="produit-det">${esc(details)}</p>` : ''}${v.domaine ? `<p class="produit-det">${esc(v.domaine)}</p>` : ''}
            ${p.description ? `<p class="produit-desc">${esc(p.description)}</p>` : ''}
            ${(p.allergenes || []).length ? `<p class="produit-det">Allergènes : ${p.allergenes.map(a => ALLERGENES[a] || a).join(', ')}</p>` : ''}
            ${p.categorie === 'vin' ? '<p class="produit-det">Contient des sulfites.</p>' : ''}</div>
          <div class="produit-bas"><span class="produit-prix">${eur(p.prix)}</span>${p.stock != null && p.stock <= 5 ? `<span class="produit-stock">Plus que ${p.stock}</span>` : ''}
            ${q ? `<div class="qte"><button data-moins="${p.id}" aria-label="Retirer">−</button><span>${q}</span><button data-plus="${p.id}" aria-label="Ajouter" ${p.stock != null && q >= p.stock ? 'disabled' : ''}>+</button></div>`
                : `<button class="btn petit" data-plus="${p.id}">Ajouter</button>`}</div></article>`;
      }).join('')}</div>
      ${onglet === 'vin' ? '<p class="evin">L\'abus d\'alcool est dangereux pour la santé, à consommer avec modération. Vente d\'alcool interdite aux mineurs : une pièce d\'identité peut être demandée au retrait.</p>' : ''}
      ${nb ? `<button class="btn grand panier-btn" data-panier>🛍️ Mon panier · ${nb} article${nb > 1 ? 's' : ''} · ${eur(total)}</button>` : ''}`;
  }
  zone.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.onglet) { onglet = b.dataset.onglet; return rendre(); }
    if (b.dataset.plus) { const p = parId[b.dataset.plus]; panier[p.id] = Math.min((panier[p.id] || 0) + 1, p.stock ?? 48, 48); sauver(); return rendre(); }
    if (b.dataset.moins) { const k = b.dataset.moins; panier[k] = (panier[k] || 1) - 1; if (!panier[k]) delete panier[k]; sauver(); return rendre(); }
    if (b.dataset.panier != null) return ouvrirPanier();
  });
  rendre();

  function ouvrirPanier() {
    const lignes = Object.entries(panier).map(([k, q]) => ({ p: parId[k], q }));
    const total = lignes.reduce((t, l) => t + l.p.prix * l.q, 0);
    const aVin = lignes.some(l => l.p.categorie === 'vin'), aTra = lignes.some(l => l.p.categorie === 'traiteur');
    const delai = Math.max(aVin ? Number(cat.delai_vin_heures) || 0 : 0, aTra ? Number(cat.delai_traiteur_heures) || 0 : 0);
    const premier = new Date(Date.now() + delai * 3600e3), max = new Date(); max.setDate(max.getDate() + (Number(cat.jours_max) || 14));
    const ferme = (cat.jours_fermes || []).map(Number);
    const fen = document.createElement('div');
    fen.className = 'fenetre';
    fen.innerHTML = `<div class="fenetre-boite" role="dialog" aria-modal="true" aria-label="Mon panier">
      <button class="fermer" aria-label="Fermer">×</button><h2>Mon panier</h2>
      <div class="panier-l">${lignes.map(l => `<div><span>${l.q} × ${esc(l.p.nom)}</span><b>${eur(l.p.prix * l.q)}</b></div>`).join('')}<div class="tot"><span>Total</span><b>${eur(total)}</b></div></div>
      <form class="form-resa form-cmd" novalidate>
        <p class="muted">Retrait sur place${delai ? ` · préparation : ${delai} h minimum` : ''}${ferme.length ? ` · fermé le ${ferme.map(j => JOURS[j]).join(', ')}` : ''}.</p>
        <div class="grille2"><label>Jour de retrait<input type="date" name="jour" required min="${iso(premier)}" max="${iso(max)}"></label>
          <label>Heure${(cat.creneaux || []).length ? `<select name="heure">${cat.creneaux.map(c => `<option>${esc(c)}</option>`).join('')}</select>` : '<input type="time" name="heure" required>'}</label></div>
        <div class="grille2"><label>Nom<input name="nom" required maxlength="60" autocomplete="name"></label><label>Téléphone<input name="telephone" type="tel" required maxlength="20" autocomplete="tel"></label></div>
        <label><span>E-mail <small>(pour le reçu)</small></span><input name="email" type="email" required maxlength="120" autocomplete="email"></label>
        <label><span>Un mot <small>(facultatif)</small></span><input name="note" maxlength="300"></label>
        <label class="piege" aria-hidden="true">Site web<input name="site_web" tabindex="-1" autocomplete="off"></label>
        ${aVin ? '<label class="case"><input type="checkbox" name="majeur"> Je certifie avoir 18 ans ou plus. Une pièce d\'identité me sera demandée au retrait.</label>' : ''}
        <label class="case"><input type="checkbox" name="cgv"> J'accepte les <a href="#" data-cgv>conditions de vente</a>${aTra ? ' (produits frais : pas de droit de rétractation)' : ''}.</label>
        <label class="case"><input type="checkbox" name="accord"> J'accepte que mes coordonnées servent uniquement à cette commande.</label>
        <button class="btn grand" type="submit">Payer ${eur(total)}</button>
        <p class="muted small">Paiement sécurisé par Stripe : nous ne voyons jamais votre numéro de carte.</p>
        <p class="msg-resa" role="status"></p>
      </form></div>`;
    document.body.append(fen);
    document.body.style.overflow = 'hidden';
    const fermer = () => { fen.remove(); document.body.style.overflow = ''; };
    fen.addEventListener('click', e => {
      if (e.target === fen || e.target.closest('.fermer')) return fermer();
      if (e.target.closest('[data-cgv]')) { e.preventDefault(); afficherCgv(cat); }
    });
    const f = fen.querySelector('form'), msg = f.querySelector('.msg-resa');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const err = t => { msg.className = 'msg-resa err'; msg.textContent = t; };
      if (o.apercu) return err('Aperçu : la commande marchera sur le site publié.');
      if (!f.jour.value) return err('Choisissez le jour de retrait.');
      if (ferme.includes(new Date(f.jour.value + 'T12:00:00').getDay())) return err('Nous sommes fermés ce jour-là.');
      if (aVin && !f.majeur.checked) return err('La vente d\'alcool est réservée aux personnes majeures.');
      if (!f.cgv.checked || !f.accord.checked) return err('Merci de cocher les deux cases d\'accord.');
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Un instant…';
      try {
        const c = await o.rpc('boutique_commander', { p_lien: o.lien, p_lignes: lignes.map(l => ({ produit: l.p.id, quantite: l.q })),
          p_nom: f.nom.value, p_telephone: f.telephone.value, p_email: f.email.value, p_jour: f.jour.value, p_heure: f.heure.value, p_note: f.note.value,
          p_majeur: aVin ? f.majeur.checked : false, p_cgv: f.cgv.checked, p_consentement: f.accord.checked, p_piege: f.site_web.value });
        const r = await fetch(FONCTION, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
          body: JSON.stringify({ action: 'payer', commande: c.id, jeton: c.jeton, retour: location.origin + location.pathname }) });
        const j = await r.json().catch(() => ({}));
        if (!j.url) {
          fetch(FONCTION, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey }, body: JSON.stringify({ action: 'abandon', commande: c.id, jeton: c.jeton }) }).catch(() => {});
          throw new Error(j.message || 'Le paiement n\'a pas pu démarrer. Réessayez dans un instant.');
        }
        panier = {}; sauver();
        location.href = j.url;
      } catch (ex) { err(ex.message); btn.disabled = false; btn.textContent = `Payer ${eur(total)}`; }
    });
  }
}

function afficherCgv(cat) {
  const fen = document.createElement('div');
  fen.className = 'fenetre';
  fen.innerHTML = `<div class="fenetre-boite"><button class="fermer" aria-label="Fermer">×</button><h2>Conditions de vente</h2>
    ${cat.vendeur ? `<div class="cgv">${para(cat.vendeur)}</div>` : ''}<div class="cgv">${para(cat.cgv || 'Conditions de vente à compléter par l\'établissement.')}</div></div>`;
  document.body.append(fen);
  fen.addEventListener('click', e => { if (e.target === fen || e.target.closest('.fermer')) fen.remove(); });
}

async function afficherSuivi(jeton, o) {
  let s = null;
  try { s = await o.rpc('boutique_suivi', { p_jeton: jeton }); } catch { /* hors ligne */ }
  if (!s) return;
  const etats = { attente_paiement: 'Paiement en cours de confirmation…', payee: 'Payée ✓ — nous préparons votre commande', prete: 'Prête ✓ — vous pouvez venir la chercher', remise: 'Retirée. Merci et à bientôt !', annulee: 'Annulée', expiree: 'Paiement non abouti' };
  const fen = document.createElement('div');
  fen.className = 'fenetre';
  fen.innerHTML = `<div class="fenetre-boite"><button class="fermer" aria-label="Fermer">×</button>
    <h2>Commande n°${esc(s.numero)}</h2><p class="etat-cmd">${esc(etats[s.statut] || s.statut)}</p>
    <p>Retrait le <b>${esc(new Date(s.retrait_jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</b> à <b>${esc(s.retrait_heure)}</b>${s.adresse ? `<br>${esc(s.adresse)}` : ''}</p>
    <div class="panier-l">${(s.lignes || []).map(l => `<div><span>${l.quantite} × ${esc(l.nom)}</span><b>${eur(l.prix * l.quantite)}</b></div>`).join('')}<div class="tot"><span>Total payé</span><b>${eur(s.total)}</b></div></div>
    ${s.contient_vin ? '<p class="muted">Pensez à votre pièce d\'identité : elle est demandée pour retirer du vin.</p>' : ''}
    <p class="muted small">Gardez cette page : son adresse permet de suivre votre commande.${s.telephone_resto ? ` Une question ? ${esc(s.telephone_resto)}` : ''}</p></div>`;
  document.body.append(fen);
  fen.addEventListener('click', e => { if (e.target === fen || e.target.closest('.fermer')) fen.remove(); });
  if (s.statut === 'attente_paiement') setTimeout(() => { fen.remove(); afficherSuivi(jeton, o); }, 4000);   // Stripe confirme en quelques secondes
}
