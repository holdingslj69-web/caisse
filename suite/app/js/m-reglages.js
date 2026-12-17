/* Réglages : Établissement, Fonctions activées, Équipe et droits, Connexions, Assistant IA, Alertes, Abonnement et données. */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db;
  const ROLE_LIB = { gerant: 'Gérant', directeur: 'Directeur', manager: 'Manager', salarie: 'Salarié' };
  const MOD_DESC = { caisse: 'Encaissement, tickets, clôtures', planning: 'Plannings, pointage, congés', factures: 'Lecture des factures, hausses de prix', stock: 'Stock, inventaires, fiches techniques', commandes: 'Bons de commande, livraisons', cave: 'Cave à vin', hygiene: 'HACCP et traçabilité', reservations: 'Carnet et plan de salle', carte: 'Cartes, allergènes, QR code', devis: 'Devis et événements', fideles: 'Fidélité et cartes cadeaux', macom: 'Réseaux sociaux', avis: 'Avis clients', compta: 'Envoi au cabinet, trésorerie' };
  const IA_SEUL = [['avis_positifs', 'Répondre seul aux avis 4 et 5 étoiles'], ['publications', 'Publier seul les publications proposées'], ['commandes', 'Envoyer seul les commandes de moins de 150 € HT'], ['factures', 'Valider seul les factures sans écart de prix'], ['planning', 'Envoyer seul le planning s’il n’a aucune alerte']];

  function rEtab(el) {
    const e = db().etab(), th = localStorage.getItem('suite-theme') || 'auto';
    el.innerHTML = `<form id="fE" style="max-width:760px"><div class="g2">${S.champ('Nom de l’établissement', 'nom', e.nom, { req: true })}${S.champ('Téléphone', 'telephone', e.telephone || '', { type: 'tel' })}</div>
      ${S.champ('Adresse', 'adresse', e.adresse || '')}<div class="g2">${S.champ('Code postal et ville', 'code_postal_ville', e.code_postal_ville || '')}${S.champ('SIRET', 'siret', e.siret || '')}</div>
      <div class="g2">${S.champ('Coefficient de charges sociales', 'charges', db().reglage('charges', 1.4), { type: 'number', step: '0.01' })}${S.champ('Heure de bascule de la journée (caisse)', 'heure_bascule', db().reglage('heure_bascule', 5), { type: 'number' })}</div>
      <div class="acts"><span></span><button class="btn main">Enregistrer</button></div></form>
      <h3>Apparence (sur cet appareil)</h3>${S.seg('theme', [['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']], th)}
      <h3>Caisse</h3><p class="note">${e.caisse_certifiee ? 'Caisse certifiée : ' + S.esc(e.caisse_certificat || '') : 'Caisse <b>non certifiée</b> : onglet Caisse « En test ». La certification (NF525 AFNOR ou LNE) est enregistrée par l’éditeur, pas depuis l’appli.'}</p>
      <h3>Établissements</h3><ul class="list">${db().etabs().map(x => `<li><div><span class="t">${S.esc(x.nom)}</span><small>${x.id === db().etabId ? 'affiché en ce moment' : ''}</small></div></li>`).join('')}</ul>
      <button class="btn" id="aE">${S.icon('plus')}Ajouter un établissement</button><p class="ex">Chaque établissement a ses propres données, droits et abonnement (39 € HT / mois). Un établissement ne voit jamais les données d’un autre.</p>`;
    S.$('#fE').onsubmit = ev => { ev.preventDefault(); const v = S.lireForm(ev.target); ['nom', 'telephone', 'adresse', 'code_postal_ville', 'siret'].forEach(k => e[k] = v[k]); db().setReglage('charges', v.charges); db().setReglage('heure_bascule', v.heure_bascule); S.remplirEtabs(); S.toast('Établissement enregistré'); S.rendre(); };
    el.querySelector('[data-seg=theme]').onclick = ev => { const b = ev.target.closest('[data-v]'); if (!b) return; ev.stopPropagation(); if (b.dataset.v === 'auto') { localStorage.removeItem('suite-theme'); delete document.documentElement.dataset.theme; } else { localStorage.setItem('suite-theme', b.dataset.v); document.documentElement.dataset.theme = b.dataset.v; } S.rendre(); };
    S.$('#aE').onclick = () => { const n = prompt('Nom du nouvel établissement'); if (!n) return; const id = db().ajouterEtablissement(n); db().choisirEtab(id); S.remplirEtabs(); S.toast('Établissement créé, vide'); S.aller('reglages'); };
  }
  function rFonctions(el) {
    el.innerHTML = `<p class="note">Tout est inclus dans l’abonnement. Coupez ce dont vous n’avez pas besoin : l’onglet disparaît, les données sont gardées.</p><div style="max-width:760px">${db().MODULES.map(m => `<label class="switch" style="margin:0;color:var(--ink)"><span><b>${S.esc(S.LIB[m])}</b><small>${S.esc(MOD_DESC[m])}</small></span><input type="checkbox" class="tg" data-m="${m}"${db().moduleActif(m) ? ' checked' : ''} aria-label="${S.esc(S.LIB[m])}"></label>`).join('')}</div>`;
    S.$$('[data-m]', el).forEach(i => i.onchange = () => { db().setModule(i.dataset.m, i.checked); S.toast(S.LIB[i.dataset.m] + (i.checked ? ' activé' : ' coupé')); S.rafraichir(); });
  }
  function rEquipe(el) {
    const M = db().all('membres'), P = db().all('permissions'), mods = db().MOD_PERM.filter(m => m === 'accueil' || m === 'equipe' || m === 'reglages' || db().moduleActif(m));
    const niv = (r, m) => { const p = P.find(x => x.role === r && x.module === m); return !p || !p.lire ? '' : p.valider ? 'valider' : p.modifier ? 'modifier' : 'lire'; };
    el.innerHTML = `<h3 style="margin-top:0">Membres</h3><ul class="list">${M.map(m => `<li data-id="${m.id}"><div><span class="t">${S.esc(m.nom)}</span><small>${S.esc(m.email || '')}${m.exemple ? ' · exemple' : ''}</small></div><div class="b"><select data-role aria-label="Rôle de ${S.esc(m.nom)}" style="width:auto">${Object.entries(ROLE_LIB).map(([k, l]) => `<option value="${k}"${m.role === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div></li>`).join('')}</ul>
      <button class="btn" id="inv">${S.icon('mail')}Inviter une personne</button>
      <h3>Droits par rôle</h3><p class="ex">Le gérant a tous les droits. Justificatifs d’absence : gérant seul, quel que soit le réglage.</p>
      <div class="scroll"><table class="rec matrix"><thead><tr><th>Module</th>${['directeur', 'manager', 'salarie'].map(r => `<th>${ROLE_LIB[r]}</th>`).join('')}</tr></thead><tbody>
      ${mods.map(m => `<tr><td>${S.esc(S.LIB[m] || (m === 'equipe' ? 'Équipe (fiches, taux)' : m))}</td>${['directeur', 'manager', 'salarie'].map(r => `<td><select data-p="${r}|${m}" aria-label="${ROLE_LIB[r]} · ${S.esc(S.LIB[m] || m)}" style="min-height:40px;width:auto">${[['', 'Aucun'], ['lire', 'Lire'], ['modifier', 'Modifier'], ['valider', 'Valider']].map(([k, l]) => `<option value="${k}"${niv(r, m) === k ? ' selected' : ''}>${l}</option>`).join('')}</select></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    S.$$('[data-role]', el).forEach(s => s.onchange = () => { db().upd('membres', s.closest('li').dataset.id, { role: s.value }); S.toast('Rôle modifié'); });
    S.$$('[data-p]', el).forEach(s => s.onchange = () => { const [r, m] = s.dataset.p.split('|'), v = s.value, p = P.find(x => x.role === r && x.module === m), row = { lire: !!v, modifier: v === 'modifier' || v === 'valider', valider: v === 'valider' }; if (p) db().upd('permissions', p.id, row); else db().add('permissions', Object.assign({ role: r, module: m }, row)); S.toast('Droit enregistré'); });
    S.$('#inv').onclick = () => { const sh = S.ouvrir(`<h2 id="sheet-t">Inviter une personne</h2><form id="fI">${S.champ('Nom', 'nom', '', { req: true })}${S.champ('E-mail', 'email', '', { type: 'email', req: true })}${S.champ('Rôle', 'role', 'salarie', { select: Object.entries(ROLE_LIB).filter(([k]) => k !== 'gerant') })}<p class="ex">Elle recevra un lien de connexion par e-mail (envoi actif une fois le projet serveur branché).</p><div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Inviter</button></div></div></form>`); sh.querySelector('#fI').onsubmit = e => { e.preventDefault(); db().add('membres', Object.assign(S.lireForm(sh), { actif: true })); S.fermer(); S.rendre(); }; };
  }
  function rConnexions(el) {
    const R = db().reglage('reseaux', {}), cab = db().reglage('cabinet', { nom: '', email: '' });
    const ligne = (t, d, s, btn) => `<li><div><span class="t">${t}</span><small>${d}</small></div><div class="b">${s}${btn || ''}</div></li>`;
    el.innerHTML = `<ul class="list" style="max-width:860px">
      ${ligne('Applis du Bistrot déjà en service', 'Schedule, Brigade, La Carte, Ma Com’, Les Fidèles : leurs données réelles restent à leur place en attendant le branchement de la suite', '', '<a class="btn" href="/applis/">Ouvrir</a>')}
      ${ligne('Caisse intégrée', 'Ventes en direct dans tous les modules', '<span class="tag warn">En test</span>')}
      ${ligne('Caisse existante (Chift)', 'Lecture chaque nuit des ventes et clôtures de 28 caisses du marché', '<span class="tag">à contractualiser</span>')}
      ${ligne('Ticket Z par photo ou fichier', 'Secours quand rien d’autre n’est branché', '<span class="tag ok">disponible</span>')}
      ${['google', 'instagram', 'facebook', 'tiktok'].map(r => ligne({ google: 'Fiche Google (avis, publications)', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' }[r], R[r] ? 'Connecté' : 'Non connecté', R[r] ? '<span class="tag ok">connecté</span>' : '<span class="tag">à connecter</span>', `<button class="btn" data-r="${r}">${R[r] ? 'Déconnecter' : 'Connecter'}</button>`)).join('')}
    </ul>
    <form id="fC" style="max-width:760px"><h3>Adresse e-mail des factures</h3>${S.champ('Adresse dédiée (transférez-y vos factures)', 'email_factures', db().reglage('email_factures', ''))}
      <h3>Cabinet comptable</h3><div class="g2">${S.champ('Cabinet', 'cab_nom', cab.nom || '')}${S.champ('E-mail du cabinet', 'cab_email', cab.email || '', { type: 'email' })}</div>${S.champ('Jour d’envoi mensuel', 'jour_envoi', db().reglage('jour_envoi', 5), { type: 'number' })}
      <div class="acts"><span></span><button class="btn main">Enregistrer</button></div></form>
      <p class="ex">Les connexions aux réseaux demandent l’accord de chaque plateforme (Google Business Profile, Meta, TikTok) : elles sont simulées dans cette version.</p>`;
    S.$$('[data-r]', el).forEach(b => b.onclick = () => { const x = Object.assign({}, db().reglage('reseaux', {})); x[b.dataset.r] = !x[b.dataset.r]; db().setReglage('reseaux', x); S.toast(x[b.dataset.r] ? 'Connexion simulée' : 'Déconnecté'); S.rendre(); });
    S.$('#fC').onsubmit = e => { e.preventDefault(); const v = S.lireForm(e.target); db().setReglage('email_factures', v.email_factures); db().setReglage('cabinet', { nom: v.cab_nom, email: v.cab_email }); db().setReglage('jour_envoi', v.jour_envoi); S.toast('Connexions enregistrées'); };
  }
  function rIA(el) {
    const seul = db().reglage('ia_seul', []);
    el.innerHTML = `<form id="fA" style="max-width:760px"><label>Ton des réponses et publications</label>${S.seg('ton', [['chaleureux', 'Chaleureux'], ['professionnel', 'Professionnel'], ['decontracte', 'Décontracté']], db().reglage('ton', 'chaleureux'))}
      ${S.champ('Signature', 'signature', db().reglage('signature', ''))}
      <h3>Ce que l’assistant peut faire seul</h3><p class="ex">Par défaut, rien : il propose, vous validez.</p>
      ${IA_SEUL.map(([k, l]) => `<label class="switch" style="margin:0;color:var(--ink)"><span><b>${S.esc(l)}</b></span><input type="checkbox" class="tg" name="ia_${k}"${seul.includes(k) ? ' checked' : ''}></label>`).join('')}
      <div class="acts"><span></span><button class="btn main">Enregistrer</button></div></form>
      <p class="note">${S.icon('lock')} L’assistant (API Claude) est appelé uniquement depuis le serveur, jamais depuis votre navigateur. Il ne publie jamais une réponse à un avis à risque (hygiène, santé, accident) et ne promet aucun geste commercial. ${db().pilote === 'local' ? '<b>Dans cette copie locale, ses lectures et textes sont des exemples.</b>' : ''}</p>`;
    let ton = db().reglage('ton', 'chaleureux');
    el.querySelector('[data-seg=ton]').onclick = ev => { const b = ev.target.closest('[data-v]'); if (!b) return; ev.stopPropagation(); ton = b.dataset.v; S.$$('[data-seg=ton] button', el).forEach(x => x.setAttribute('aria-pressed', x === b)); };
    S.$('#fA').onsubmit = e => { e.preventDefault(); const v = S.lireForm(e.target); db().setReglage('ton', ton); db().setReglage('signature', v.signature); db().setReglage('ia_seul', IA_SEUL.map(x => x[0]).filter(k => v['ia_' + k])); S.toast('Assistant réglé'); };
  }
  function rAlertes(el) {
    const F = [['alerte_food_cost', 'Food cost maximum (%)', 32], ['alerte_masse_salariale', 'Masse salariale / CA maximum (%)', 38], ['ecart_prix', 'Écart de prix fournisseur toléré (%)', 3], ['coef_vin', 'Coefficient vin à la bouteille', 3.2], ['coef_verre', 'Coefficient vin au verre', 4], ['rappel_temperatures', 'Rappel des relevés de température (heure)', 10]];
    el.innerHTML = `<form id="fL" style="max-width:760px"><div class="g2">${F.map(([k, l, d]) => S.champ(l, k, db().reglage(k, d), { type: 'number', step: '0.1' })).join('')}</div>
      <label class="switch" style="color:var(--ink)"><span><b>Demander un avis après chaque repas</b><small>À tous les clients qui l’ont accepté, sans tri</small></span><input type="checkbox" class="tg" name="demande_avis"${db().reglage('demande_avis', true) ? ' checked' : ''}></label>
      <div class="acts"><span></span><button class="btn main">Enregistrer</button></div></form>`;
    S.$('#fL').onsubmit = e => { e.preventDefault(); Object.entries(S.lireForm(e.target)).forEach(([k, v]) => db().setReglage(k, v)); S.toast('Alertes enregistrées'); };
  }
  function rAbonnement(el) {
    const cfg = window.SUITE_CONFIG || {};
    el.innerHTML = `<div class="figs"><div><small>Offre</small><b>Tout inclus</b><em>tous les modules</em></div><div><small>Prix</small><b>39 € HT</b><em>par mois et par établissement</em></div><div><small>Statut</small><b>Essai</b><em>paiement non branché</em></div></div>
      <div class="note">${S.icon('lock')} Paiement par Stripe, <b>mode test uniquement</b> à ce stade. ${cfg.stripePublishableKey ? 'Clé de test présente.' : 'Clé publique de test (pk_test_…) à renseigner dans config.js ; la clé secrète reste côté serveur.'}</div>
      <button class="btn" disabled>Gérer le moyen de paiement</button>
      <h3>Vos données</h3>
      <div class="acts" style="justify-content:flex-start"><button class="btn" id="exp">${S.icon('dl')}Exporter toutes les données (JSON)</button><button class="btn warn" id="sup">${S.icon('trash')}Demander la suppression de l’établissement</button></div>
      <p class="ex">La suppression efface les données tout de suite de l’appli ; les pièces que la loi impose de garder (caisse : 6 ans, factures : 10 ans) sont conservées à part puis purgées à échéance.</p>
      <h3>Documents</h3><ul class="list"><li><a href="legal/cgv.html" target="_blank" rel="noopener">Conditions générales de vente</a><span class="tag warn">À FAIRE VALIDER</span></li><li><a href="legal/confidentialite.html" target="_blank" rel="noopener">Politique de confidentialité</a><span class="tag warn">À FAIRE VALIDER</span></li><li><a href="legal/sous-traitance.html" target="_blank" rel="noopener">Accord de sous-traitance (RGPD art. 28)</a><span class="tag warn">À FAIRE VALIDER</span></li><li><a href="legal/mentions-legales.html" target="_blank" rel="noopener">Mentions légales</a><span class="tag warn">À FAIRE VALIDER</span></li></ul>
      ${db().pilote === 'local' ? `<h3>Copie de travail</h3><p class="ex">Données enregistrées dans ce navigateur${db().reglage('copie_le') ? ', copiées du Bistrot le ' + S.dd(db().reglage('copie_le').slice(0, 10)) : ''}.</p><button class="btn" id="rz">Repartir de la copie du Bistrot</button>` : ''}`;
    S.$('#exp').onclick = () => S.telecharger('donnees-' + db().etab().nom.replace(/\W+/g, '-').toLowerCase() + '-' + S.today() + '.json', db().exporter(), 'application/json');
    S.$('#sup').onclick = async () => { if (!(await S.confirmer('Supprimer l’établissement ?', `Toutes les données de <b>${S.esc(db().etab().nom)}</b> seront retirées de l’appli. Exportez-les avant si besoin. Cette demande ne peut pas être annulée depuis l’appli.`, 'Supprimer', true))) return; const reste = db().demanderSuppression(); if (reste) { S.remplirEtabs(); S.aller('accueil'); S.toast('Établissement supprimé'); } else db().reinitialiser(); };
    const rz = S.$('#rz'); if (rz) rz.onclick = async () => { if (await S.confirmer('Repartir de la copie ?', 'Les modifications faites dans ce navigateur seront perdues.', 'Repartir', true)) db().reinitialiser(); };
  }

  S.module({
    id: 'reglages', etat: { vue: 'etab' }, sous: 'Établissement, fonctions, équipe, connexions, assistant, alertes, abonnement',
    rendre(el, st) {
      el.innerHTML = `<div class="tools">${S.seg('vue', [['etab', 'Établissement'], ['fonctions', 'Fonctions activées'], ['equipe', 'Équipe et droits'], ['connexions', 'Connexions'], ['ia', 'Assistant IA'], ['alertes', 'Alertes'], ['abonnement', 'Abonnement et données']], st.vue)}</div><div id="rgv"></div>`;
      ({ etab: rEtab, fonctions: rFonctions, equipe: rEquipe, connexions: rConnexions, ia: rIA, alertes: rAlertes, abonnement: rAbonnement })[st.vue](S.$('#rgv'));
    },
  });
})();
