// Page du client : sa note en direct sur son téléphone, et le paiement par Stripe (note.html#<lien>).
// Le lien est tiré au hasard par la caisse (caisse_note_lien) ; la page ne montre que le prénom et cette note.
import { CONFIG } from './config.js';
import './applis.js';   // pied de page : version et informations légales

const page = document.getElementById('page');
const lien = location.hash.slice(1).trim().toLowerCase();
const retourPaiement = new URLSearchParams(location.search).has('paye');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euros = n => Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
const jour = d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
let occupe = false;

async function voir() {
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/note_client_voir`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey }, body: JSON.stringify({ p_lien: lien }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || 'Note introuvable.');
  return d;
}

async function payer(quoi, bouton) {
  if (occupe) return;
  occupe = true; bouton.disabled = true; bouton.textContent = 'Ouverture du paiement…';
  try {
    const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/note-paiement`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
      body: JSON.stringify({ action: 'payer', lien, quoi, retour: location.origin + location.pathname }),
    });
    const d = await r.json().catch(() => ({}));
    if (!d.ok || !d.url) throw new Error(d.message || 'Paiement indisponible : réglez au comptoir, merci.');
    location.href = d.url;
  } catch (e) {
    occupe = false; afficher(await voir().catch(() => null), e.message);
  }
}

function afficher(d, erreur = '') {
  if (!d) { page.innerHTML = '<p class="message">Note introuvable. Demandez un nouveau QR code au comptoir.</p>'; return; }
  const ouverte = d.statut === 'ouverte';
  const duTotal = d.dettes.reduce((t, x) => t + Number(x.montant), 0);
  page.innerHTML = `<div class="tete"><div class="etoile">★</div><h1>${ouverte ? 'Ma note' : 'Merci' + (d.client ? ' ' + esc(d.client) : '') + ' !'}</h1><p>${esc(d.enseigne)}</p></div>
    ${ouverte ? `<ul class="lignes">${d.lignes.map(l => `<li><span>${l.quantite} × ${esc(l.libelle)}</span><span>${euros(l.montant)}</span></li>`).join('') || '<li><span>Rien pour l\'instant</span></li>'}</ul>
      <div class="total"><span>Total</span><span>${euros(d.total)}</span></div>
      ${d.paiement_en_cours || retourPaiement ? '<p class="ok">✓ Paiement reçu. Il arrive à la caisse, vous pouvez partir tranquille.</p>'
        : Number(d.total) > 0 ? '<button data-payer="note">Payer ' + euros(d.total) + ' sur mon téléphone</button>' : ''}`
    : '<p class="ok">✓ Cette note est réglée.</p>'}
    ${d.dettes.length ? `<div class="du"><h2>Parti sans payer</h2>
      ${d.dettes.map(x => `<p>Note du ${jour(x.jour)} : <b>${euros(x.montant)}</b></p>`).join('')}
      ${d.dettes_en_cours ? '<p class="ok">✓ Règlement reçu, merci.</p>' : `<button data-payer="compte">Régler ${euros(duTotal)}</button>`}</div>` : ''}
    <p class="erreur">${esc(erreur)}</p>
    <p class="mentions">Paiement sécurisé par Stripe : votre carte n'est jamais enregistrée par le Bistrot. Vous pouvez aussi régler au comptoir.</p>`;
  page.querySelectorAll('[data-payer]').forEach(b => b.addEventListener('click', () => payer(b.dataset.payer, b)));
}

async function boucle() {
  if (!occupe) { try { afficher(await voir()); } catch (e) { afficher(null); } }
  setTimeout(boucle, 15000);
}
if (!/^[0-9a-f]{36}$/.test(lien)) afficher(null); else boucle();
