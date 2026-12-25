// Mini-tutos : quatre écrans au plus par module, avec le vrai nom des boutons. Un bouton renommé dans un module = son tuto change aussi (tests/suite/tutos.mjs).
// Dessins : b = bouton, l = ligne d'écran (titre, détail, action), o = onglets (le premier est allumé).
const b = (t, or) => `<span class="t-b${or ? ' or' : ''}">${t}</span>`;
const l = (t, d, a = '') => `<div class="t-l"><div><b>${t}</b><small>${d}</small></div>${a ? b(a) : ''}</div>`;
const o = (...x) => `<div class="t-o">${x.map((t, i) => `<span${i ? '' : ' class="on"'}>${t}</span>`).join('')}</div>`;
export const TUTOS = {
  schedule: { nom: 'Schedule', ecrans: [
    ['Ajoute ton équipe', 'Onglet Équipe : une fiche par personne, puis « Créer un code ». Elle le tape à sa première connexion et choisit son mot de passe.', o('👥 Équipe', '📅 Planning') + l('Sarah M.', 'Serveuse · 35 h', 'Créer un code')],
    ['Fais ton planning', 'Onglet Planning : touche une case pour poser un horaire. Les heures et les repos se contrôlent tout seuls.', '<div class="t-g"><i></i><i>Lun</i><i>Mar</i><i>Mer</i><b>Sarah</b><span class="c">10h–15h</span><span class="c">10h–15h</span><span>＋</span><b>Karim</b><span>＋</span><span class="c">17h–0h</span><span class="c">17h–0h</span></div>'],
    ['Publie', 'Tant que tu n\'as pas touché « Publier », l\'équipe ne voit rien. Après, chacun voit sa semaine sur son téléphone.', b('Publier', 1)],
    ['Pose la pointeuse', 'Sur une tablette fixe du restaurant, ouvre « Pointeuse ». Chacun pointe avec son code, sans photo ni localisation.', l('Pointeuse', 'Arrivée et départ, sur la tablette')]] },
  equipe: { nom: 'Ton planning', ecrans: [
    ['Tes horaires', 'Onglet Planning : ta semaine, dès que le gérant l\'a publiée.', o('📅 Planning', '📨 Demandes') + l('Mardi', '10h–15h · 18h–23h')],
    ['Tes demandes', 'Un congé, une absence, un échange : tout part de l\'onglet Demandes. Tu vois la réponse au même endroit.', o('📨 Demandes', '📅 Planning')],
    ['Tes heures', 'Pointe à l\'arrivée et au départ sur la tablette, avec ton code. Tes heures arrivent dans l\'onglet Relevés : vérifie, puis signe.', o('✍️ Relevés', '👤 Compte')]] },
  hygiene: { nom: 'Hygiène', ecrans: [
    ['Tout est dans « À faire »', 'Les frigos à relever, le nettoyage du jour, les dates qui approchent. Quand la liste est vide, c\'est fini.', l('Températures', 'Chambre froide, Frigo du bar', 'Relever') + l('Plans de travail', 'Cuisine', '✓')],
    ['Une livraison arrive', 'Prends le bon et les produits en photo, note les températures. Le reste se range tout seul.', o('▤ Livraison', '✎ Étiquettes') + b('C\'est reçu', 1)],
    ['Une étiquette', 'Choisis préparation, entamé, décongelé ou congelé : la date limite se calcule, tu imprimes.', '<div class="t-e"><b>SAUCE TOMATE</b><small>Fait le 12/03 · Sarah</small><strong>À utiliser avant le 15/03</strong></div>'],
    ['Un contrôle ?', 'Onglet Contrôle : ton plan sanitaire et tout le registre, en un seul PDF à montrer.', o('Contrôle', 'Photos') + b('📄 Dossier PDF')]] },
  brigade: { nom: 'Achats & Marges', ecrans: [
    ['Scanne tes factures', 'En photo ou en PDF. Les prix sont lus, puis la facture est rangée dans Documents. Vérifie les prix lus avant d\'enregistrer.', b('Scanner une facture', 1)],
    ['Vois ce qui augmente', 'Dès la deuxième facture d\'un fournisseur, les hausses s\'affichent, produit par produit.', l('Beurre doux 1 kg', '8,20 € → 9,10 €', '+ 11 %')],
    ['Fais tes fiches techniques', 'Un nom, des ingrédients, une quantité. Le coût se calcule et un prix de vente t\'est proposé. C\'est toi qui choisis.', l('Tartare de bœuf', 'Coût 5,10 € · vendu 18 €', 'Marge 69 %')],
    ['Suis ta marge', 'Onglet Inventaire : dépose le ticket Z ou le rapport de ventes de ta caisse, et tu connais ta marge.', o('Inventaire', 'Fiches techniques')]] },
  documents: { nom: 'Documents', ecrans: [
    ['Tout est rangé', 'Tes factures scannées arrivent ici toutes seules, avec le fichier d\'origine. Cherche par fournisseur, date ou montant.', l('Metro · facture 4512', '12 mars · 384,20 €', 'Ouvrir')],
    ['À payer', 'Chaque facture a sa date limite. Tu es prévenu avant, puis tu touches « Payée ».', l('Boucherie Martin', 'dans 3 jours · 212 €', 'Payée ✓')],
    ['Tes fournisseurs', 'Contact, jours de commande, délai de paiement : une fiche par fournisseur.', b('＋ Fournisseur')]] },
  carte: { nom: 'La Carte', ecrans: [
    ['Écris ta carte', 'Crée une rubrique, puis ajoute tes plats, tes prix et les allergènes.', b('＋ Nouvelle rubrique', 1) + l('Entrées', '3 plats')],
    ['Choisis sa présentation', 'L\'assistant te propose des mises en page. Rien ne change tant que tu n\'as pas choisi.', b('✦ Assistant mise en page')],
    ['Montre-la', 'Onglet QR et papier : un QR code pour tes tables, une version à imprimer, et la page que voient tes clients.', o('QR et papier', 'Ma carte') + b('🖨 Imprimer la carte papier')]] },
  macom: { nom: 'Ma Com\'', ecrans: [
    ['Prends une photo', 'Le studio l\'améliore dans ton téléphone. L\'originale est toujours gardée.', b('✨ Retoucher au studio', 1)],
    ['Prépare ta publication', 'L\'assistant écrit une légende, tu la corriges et tu choisis le jour.', b('✦ Écrire la légende avec l\'assistant')],
    ['Publie en un geste', 'Le jour venu, touche « Partager » : ton téléphone ouvre Instagram ou Facebook. Rien ne part sans toi.', b('Partager') + b('✓ C\'est publié')],
    ['Réponds aux avis', 'Colle un avis : une réponse polie t\'est proposée, à relire avant de la publier.', b('✦ Préparer la réponse avec l\'assistant')]] },
};
const CSS = `.tuto{border:0;padding:0;margin:auto;width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 24px);border-radius:18px;background:#fffdf8;color:#1f2a24;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 18px 60px rgba(0,0,0,.35)}
.tuto::backdrop{background:rgba(31,42,36,.6)}.tuto *{box-sizing:border-box}
.tuto .t-d{background:#ece4d6;min-height:170px;padding:22px 20px;display:flex;flex-direction:column;gap:10px;justify-content:center;align-items:center}
.tuto .t-c{padding:18px 20px 8px;min-height:158px}.tuto h2{font:400 23px/1.25 Georgia,serif;margin:0 0 6px}.tuto h2:focus{outline:0}.tuto p{margin:0;color:#3d4a43}
.tuto .t-n{font-size:13px;color:#5a6660;margin:0 0 4px}
.tuto .t-p{display:flex;gap:8px;align-items:center;padding:12px 20px 18px}.tuto .t-p button{font:inherit;min-height:46px;border-radius:12px;padding:0 18px;border:1px solid #1f2a24;background:none;color:#1f2a24;cursor:pointer}
.tuto .t-p .t-suite{background:#1f2a24;color:#f5efe4;margin-left:auto;font-weight:600}.tuto .t-p .t-passer{border-color:transparent;padding:0 8px;color:#5a6660}.tuto button:focus-visible{outline:3px solid #c8a45c;outline-offset:2px}
.t-b{display:inline-block;background:#fffdf8;border:1px solid #1f2a24;border-radius:10px;padding:8px 14px;font-weight:600;font-size:14px;white-space:nowrap}.t-b.or{background:#c8a45c;border-color:#c8a45c;font-size:16px;padding:11px 20px}
.t-l{display:flex;gap:10px;align-items:center;justify-content:space-between;width:100%;background:#fffdf8;border:1px solid #ddd2c0;border-radius:12px;padding:9px 12px}.t-l b,.t-l small{display:block}.t-l small{color:#5a6660;font-size:13px}.t-l .t-b{padding:5px 10px;font-size:13px}
.t-o{display:flex;gap:6px}.t-o span{padding:7px 13px;border-radius:99px;font-size:14px;background:#fffdf8;color:#5a6660}.t-o .on{background:#1f2a24;color:#f5efe4}
.t-g{display:grid;grid-template-columns:auto repeat(3,1fr);gap:5px;width:100%;font-size:13px;align-items:center;text-align:center}.t-g i{font-style:normal;color:#5a6660}.t-g b{text-align:left}.t-g span{background:#fffdf8;border:1px dashed #c9bda8;border-radius:8px;padding:9px 2px}.t-g .c{background:#dfe9e0;border:1px solid #9db8a3}
.t-e{background:#fff;border:1px solid #c9bda8;padding:12px 18px;text-align:center}.t-e b,.t-e small,.t-e strong{display:block}`;
export function montrerTuto(id, fin = () => {}) {
  const T = TUTOS[id]; if (!T || document.querySelector('dialog.tuto')) return;
  if (!document.getElementById('css-tuto')) { const s = document.createElement('style'); s.id = 'css-tuto'; s.textContent = CSS; document.head.append(s); }
  const d = document.createElement('dialog'); d.className = 'tuto'; d.setAttribute('aria-labelledby', 'tuto-titre'); document.body.append(d);
  let i = 0;
  const dessiner = () => {
    const [t, p, m] = T.ecrans[i], n = T.ecrans.length, der = i === n - 1;
    d.innerHTML = `<div class="t-d" aria-hidden="true">${m}</div><div class="t-c"><p class="t-n">${T.nom} · ${i + 1} sur ${n}</p><h2 id="tuto-titre" tabindex="-1">${t}</h2><p>${p}</p></div>
      <div class="t-p">${i ? '<button type="button" class="t-avant">Retour</button>' : ''}${der ? '' : '<button type="button" class="t-passer">Passer</button>'}<button type="button" class="t-suite">${der ? 'C\'est parti' : 'Suivant'}</button></div>`;
    d.querySelector('.t-suite').onclick = () => { if (der) d.close(); else { i++; dessiner(); } };
    d.querySelector('.t-avant')?.addEventListener('click', () => { i--; dessiner(); });
    d.querySelector('.t-passer')?.addEventListener('click', () => d.close());
    d.querySelector('#tuto-titre').focus();
  };
  d.addEventListener('close', () => { d.remove(); fin(); });
  dessiner(); d.showModal(); d.querySelector('#tuto-titre').focus();
}
