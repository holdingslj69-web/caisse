// Page client du QR imprimé sur la note : « Gagnez les points de ce repas ».
// Le code du ticket est après le # de l'adresse (jamais envoyé au site, seulement à l'appli fidélité).
// Le client remplit et coche lui-même ses accords (RGPD : règlement et SMS séparés, SMS facultatif).
import { CONFIG } from './config.js';
import { envoyerLien } from './fidele-lien.js';
import './applis.js';   // pied de page : version et informations légales

const page = document.getElementById('page');
const site = CONFIG.fideliteSite.replace(/\/$/, '');
const code = decodeURIComponent(location.hash.slice(1)).trim().toLowerCase();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euros = n => Number(n).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

async function appeler(corps) {
  const { action, ...donnees } = corps;
  const r = await fetch(CONFIG.supabaseUrl + '/rest/v1/rpc/fid_bon', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
    body: JSON.stringify({ p_bon: code, p_donnees: action === 'reclamer' ? donnees : null }),
  });
  let d = null;
  try { d = await r.json(); } catch {}
  if (!r.ok || !d) return { ok: false, message: 'Service momentanément indisponible, réessayez dans un instant.' };
  if (d.ok && action === 'reclamer') d.email_envoye = await envoyerLien(donnees.email, d.etab);   // un échec n'annule pas les points
  return d;
}

function message(titre, texte, lien = true) {
  page.innerHTML = `<div class="tete"><div class="etoile">★</div><h1>${esc(titre)}</h1></div>
    <p class="message">${esc(texte)}</p>
    ${lien ? `<a class="carte-lien" href="${site}/">Découvrir Les Fidèles du Bistrot</a>` : ''}`;
}

function formulaire(info) {
  const jusqu = new Date(info.expire_le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  page.innerHTML = `<div class="tete"><div class="etoile">★</div>
      <h1>Gagnez les points de ce repas</h1>
      <p>Votre note de <span class="montant">${euros(info.montant)}</span> vous attend, jusqu'au ${esc(jusqu)}.</p></div>
    <form novalidate autocomplete="on">
      <label>E-mail<input name="email" type="email" required maxlength="120" inputmode="email" autocomplete="email" autocapitalize="off"></label>
      <p class="astuce">Vous avez déjà une carte ? Indiquez l'e-mail de votre carte : les points y seront ajoutés.</p>
      <label>Prénom<input name="prenom" type="text" required maxlength="40" autocomplete="given-name" autocapitalize="words"></label>
      <label>Téléphone <small>(facultatif)</small><input name="telephone" type="tel" maxlength="20" autocomplete="tel" inputmode="tel"></label>
      <label>Anniversaire <small>(facultatif, pour une attention le jour J)</small><input name="date_naissance" type="date" autocomplete="bday"></label>
      <fieldset><legend>Vos accords</legend>
        <label class="case"><input type="checkbox" name="majeur"> <span>J'ai 18 ans ou plus</span></label>
        <label class="case"><input type="checkbox" name="cgu"> <span>J'accepte le <a href="${site}/reglement.html" target="_blank" rel="noopener">règlement du programme</a></span></label>
        <label class="case"><input type="checkbox" name="consent_sms"> <span>J'accepte de recevoir les offres du Bistrot par SMS <small>(facultatif)</small></span></label>
      </fieldset>
      <p class="erreur" role="alert"></p>
      <button>Créditer mes points</button>
      <p class="mentions">Vos informations servent uniquement au programme de fidélité du Bistrot. Vous pouvez les consulter ou supprimer votre compte à tout moment depuis votre carte (<a href="${site}/confidentialite.html" target="_blank" rel="noopener">confidentialité</a>).</p>
    </form>`;
  const f = page.querySelector('form'), err = page.querySelector('.erreur'), bouton = page.querySelector('button');
  f.onsubmit = async e => {
    e.preventDefault(); err.textContent = '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.value.trim())) { err.textContent = 'Vérifiez votre adresse e-mail.'; return f.email.focus(); }
    if (!f.prenom.value.trim()) { err.textContent = 'Indiquez votre prénom.'; return f.prenom.focus(); }
    if (!f.majeur.checked) return (err.textContent = 'Le programme est réservé aux personnes majeures.');
    if (!f.cgu.checked) return (err.textContent = 'Il faut accepter le règlement du programme.');
    bouton.disabled = true; bouton.textContent = 'Un instant…';
    const r = await appeler({ action: 'reclamer', email: f.email.value.trim(), prenom: f.prenom.value.trim(), telephone: f.telephone.value.trim(),
      date_naissance: f.date_naissance.value, majeur: true, cgu: true, consent_sms: f.consent_sms.checked }).catch(() => ({ ok: false, message: 'Pas de connexion internet ? Réessayez.' }));
    if (!r.ok) {
      if (r.etat) return message('Oups', r.message);
      err.textContent = r.message || 'Une erreur est survenue, réessayez.';
      bouton.disabled = false; bouton.textContent = 'Créditer mes points'; return;
    }
    history.replaceState(null, '', location.pathname);  // le code a servi : on l'enlève de l'adresse
    page.classList.add('bravo');
    page.innerHTML = `<div class="tete"><div class="etoile">★</div><h1>Bravo, c'est fait !</h1>
        <p><span class="montant">+${esc(r.points)} point${r.points > 1 ? 's' : ''}</span> sur votre carte de fidélité.</p></div>
      <p class="message">${r.email_envoye ? 'Ouvrez l\'e-mail que nous venons de vous envoyer : il affiche votre carte sur votre téléphone. Présentez-la à la caisse lors de votre prochaine visite.' : 'Retrouvez votre carte sur le site des Fidèles avec votre adresse e-mail.'}</p>
      <a class="carte-lien" href="${site}/">Voir ma carte</a>`;
  };
}

async function demarrer() {
  if (!/^[0-9a-f]{20}$/.test(code)) return message('QR code incomplet', 'Scannez à nouveau le QR imprimé en bas de votre note.');
  const info = await appeler({ action: 'info' }).catch(() => null);
  if (!info) return message('Pas de connexion', 'Vérifiez votre connexion internet puis rechargez la page.', false);
  if (!info.ok) return message(info.etat === 'utilise' ? 'Déjà crédité' : 'Oups', info.message || 'Ce QR code n\'est plus valable.');
  formulaire(info);
}
demarrer();
