/* Les Fidèles (carte Wallet, points depuis la caisse, cartes cadeaux, campagnes avec consentement),
   Ma Com' (publications proposées par l'IA, contrôle loi Évin), Avis (réponses IA validées, demandes d'avis à tous les clients). */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db;
  const MENTION_EVIN = 'L’abus d’alcool est dangereux pour la santé, à consommer avec modération.';
  const ALCOOL = /\b(vins?|bières?|cocktails?|champagnes?|spritz|apéro|apéritifs?|kir|pastis|whisky|rhum|gin|morgon|brouilly|saint-joseph|mâcon|côtes-du-rhône|crozes|pinte|pression|ipa)\b/i;
  const INTERDIT = /\b(happy hour|à volonté|open bar|ivresse|cuite|pas cher|2 pour 1|offert|gratuit|fête|soirée)\b/i;

  // ================================================================ Les Fidèles
  function vueFideles(el, st) {
    const v = st.vue || 'clients', Cl = db().all('clients'), K = db().all('cartes_fidelite'), mois = S.today().slice(0, 7);
    el.innerHTML = S.figs([['Clients fidèles', K.length], ['Ont accepté les messages', Cl.filter(c => c.consentement_marketing).length], ['Points ce mois', S.num(db().all('mouvements_points', m => m.cree_le.startsWith(mois)).reduce((a, m) => a + m.points, 0), 0), 'crédités depuis la caisse'], ['Cartes cadeaux en cours', S.eur(db().all('cartes_cadeaux').reduce((a, c) => a + c.solde, 0))]]) +
      `<div class="tools">${S.seg('vue', [['clients', 'Clients'], ['cadeaux', 'Cartes cadeaux'], ['campagnes', 'Campagnes']], v)}</div><div id="fv"></div>`;
    ({ clients: fClients, cadeaux: fCadeaux, campagnes: fCampagnes })[v](S.$('#fv'));
  }
  function fClients(el) {
    el.innerHTML = `<div class="tools"><p class="ex" style="margin:0">Carte dans Apple Wallet / Google Wallet ; points crédités à chaque ticket de caisse rattaché au client.</p><button class="btn main" id="cN">${S.icon('plus')}Nouveau client</button></div>
      <ul class="list">${db().all('clients').map(c => { const k = db().all('cartes_fidelite', { client_id: c.id })[0]; return `<li><div><span class="t">${S.esc(c.nom)}</span><small>${k ? S.esc(k.numero) + ' · ' + S.esc(k.wallet || '') : 'pas de carte'}${c.consentement_marketing ? ' · accepte les messages' : ' · pas de messages'}${c.exemple ? ' · exemple' : ''}</small></div><b style="font:700 22px 'Barlow Condensed',sans-serif">${k ? k.points + ' pts' : ''}</b></li>`; }).join('')}</ul>`;
    S.$('#cN').onclick = () => {
      const sh = S.ouvrir(`<h2 id="sheet-t">Nouveau client fidèle</h2><form id="fC">${S.champ('Nom', 'nom', '', { req: true })}<div class="g2">${S.champ('E-mail', 'email', '', { type: 'email' })}${S.champ('Téléphone', 'telephone', '', { type: 'tel' })}</div>
        <label style="display:flex;gap:10px;align-items:flex-start;color:var(--ink);font-size:15px"><input type="checkbox" name="consentement_marketing"> Le client accepte de recevoir les offres et nouvelles du restaurant (case non cochée par défaut, retrait possible à tout moment).</label>
        <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Créer la carte</button></div></div></form>`);
      sh.querySelector('#fC').onsubmit = e => { e.preventDefault(); const v = S.lireForm(sh); const c = db().add('clients', Object.assign(v, { consentement_le: v.consentement_marketing ? new Date().toISOString() : null, origine: 'Comptoir' })); db().add('cartes_fidelite', { client_id: c.id, numero: 'BIS-' + (1040 + db().all('cartes_fidelite').length), wallet: 'à ajouter', points: 0 }); S.fermer(); S.toast('Carte créée'); S.rendre(); };
    };
  }
  function fCadeaux(el) {
    el.innerHTML = `<div class="tools"><span></span><button class="btn main" id="gN">${S.icon('plus')}Vendre une carte cadeau</button></div><ul class="list">${db().all('cartes_cadeaux').map(c => `<li data-id="${c.id}"><div><span class="t">${S.esc(c.code)}</span><small>${S.eur(c.montant_initial)} · valable jusqu’au ${S.dd(c.expire_le)}</small></div><div class="b"><b style="font:700 22px 'Barlow Condensed',sans-serif;align-self:center">${S.eur2(c.solde)}</b>${c.solde > 0 ? '<button class="btn" data-u>Utiliser</button>' : ''}</div></li>`).join('') || S.vide('Aucune carte cadeau.')}</ul>`;
    S.$('#gN').onclick = () => { const m = +prompt('Montant de la carte cadeau (€)'); if (!m) return; const code = 'CAD-' + Math.random().toString(36).slice(2, 6).toUpperCase(); db().add('cartes_cadeaux', { code, montant_initial: m, solde: m, expire_le: S.addD(S.today(), 365) }); S.toast('Carte ' + code + ' créée · à encaisser en caisse'); S.rendre(); };
    S.$$('[data-u]', el).forEach(b => b.onclick = () => { const c = db().get('cartes_cadeaux', b.closest('li').dataset.id), m = +prompt('Montant utilisé (max ' + c.solde + ' €)'); if (!m || m > c.solde) return; db().upd('cartes_cadeaux', c.id, { solde: Math.round((c.solde - m) * 100) / 100 }); S.rendre(); });
  }
  function fCampagnes(el) {
    const n = db().all('clients', c => c.consentement_marketing).length;
    el.innerHTML = `<div class="tools"><p class="ex" style="margin:0">Envoyées uniquement aux ${n} client(s) qui l’ont accepté, avec un lien de désinscription.</p><button class="btn main" id="kN">${S.icon('plus')}Nouvelle campagne</button></div>
      <ul class="list">${db().all('campagnes').map(c => `<li><div><span class="t">${S.esc(c.nom)}</span><small>${S.esc(c.message || '').slice(0, 90)}</small></div>${c.statut === 'envoyee' ? `<span class="tag">envoyée à ${c.nb_destinataires}</span>` : '<span class="tag ia">brouillon</span>'}</li>`).join('') || S.vide('Aucune campagne.')}</ul>`;
    S.$('#kN').onclick = () => {
      const sh = S.ouvrir(`<h2 id="sheet-t">Nouvelle campagne</h2><form id="fK">${S.champ('Nom', 'nom', 'Menu de Noël', { req: true })}${S.champ('Canal', 'canal', 'email', { select: [['email', 'E-mail'], ['sms', 'SMS']] })}${S.champ('Message', 'message', 'Le menu de Noël du Bistrot est arrivé : réservez votre table pour les 23 et 24 décembre.', { area: true, ia: true })}
        <p class="ex">Destinataires : ${n} client(s) consentant(s). Mention de désinscription ajoutée automatiquement.</p>
        <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button type="button" class="btn" id="br">Brouillon</button><button class="btn main">Valider l’envoi</button></div></div></form>`);
      const save = statut => { const v = S.lireForm(sh); db().add('campagnes', Object.assign(v, { statut, envoyee_le: statut === 'envoyee' ? new Date().toISOString() : null, nb_destinataires: statut === 'envoyee' ? n : null })); S.fermer(); S.toast(statut === 'envoyee' ? 'Campagne envoyée à ' + n + ' client(s) (envoi simulé)' : 'Brouillon enregistré'); S.rendre(); };
      sh.querySelector('#br').onclick = () => save('brouillon');
      sh.querySelector('#fK').onsubmit = e => { e.preventDefault(); save('envoyee'); };
    };
  }

  // ================================================================ Ma Com'
  function evin(t) { const alc = ALCOOL.test(t), out = []; if (alc && !t.includes('modération')) out.push('mention sanitaire obligatoire absente'); if (alc && INTERDIT.test(t)) out.push('formulation incitative interdite par la loi Évin (« ' + t.match(INTERDIT)[0] + ' »)'); return { alc, out }; }
  function vueMacom(el) {
    const P = db().all('publications').sort((a, b) => (a.prevue_le || '').localeCompare(b.prevue_le || ''));
    const prop = P.filter(p => p.statut === 'proposee'), val = P.filter(p => ['validee', 'publiee'].includes(p.statut));
    const cnx = db().reglage('reseaux', {});
    el.innerHTML = S.figs([['À relire', prop.length], ['Programmées', val.filter(p => p.statut === 'validee').length], ['Publiées ce mois', val.filter(p => p.statut === 'publiee').length], ['Réseaux connectés', Object.values(cnx).filter(Boolean).length + ' / 4', 'Réglages › Connexions']]) +
      `<div class="tools"><h2 class="sec" style="margin:0">Proposées par l’assistant</h2><button class="btn" id="mN">${S.icon('ia')}Proposer une publication</button></div>` +
      (prop.map(p => { const e = evin(p.texte); return S.iaBloc(`${(p.reseaux || []).join(', ')} · ${p.prevue_le ? S.dLong(p.prevue_le.slice(0, 10)) + ' ' + S.hm(p.prevue_le) : 'date à choisir'}`, `<textarea data-p="${p.id}" data-ia aria-label="Texte de la publication">${S.esc(p.texte)}</textarea>${e.out.length ? `<div class="alerts" style="margin:8px 0 0"><b>Loi Évin</b> : ${S.esc(e.out.join(' ; '))}.</div>` : e.alc ? '<p class="ex">Parle d’alcool : mention sanitaire présente.</p>' : ''}`,
        `<button class="btn" data-x="${p.id}">Refuser</button>${e.alc && !p.texte.includes('modération') ? `<button class="btn" data-ev="${p.id}">Ajouter la mention</button>` : ''}<button class="btn main" data-ok="${p.id}"${e.out.some(x => x.startsWith('formulation')) ? ' disabled' : ''}>${S.icon('ok')}Valider</button>`); }).join('') || '<p class="note">Rien à relire.</p>') +
      `<h2 class="sec">Calendrier</h2><ul class="list">${val.map(p => `<li><div><span class="t">${S.esc(p.texte.slice(0, 80))}…</span><small>${(p.reseaux || []).join(', ')} · ${p.prevue_le ? S.dd(p.prevue_le.slice(0, 10)) + ' ' + S.hm(p.prevue_le) : ''}</small></div><span class="tag">${p.statut === 'publiee' ? 'publiée' : 'programmée'}</span></li>`).join('') || S.vide('Aucune publication programmée.')}</ul>
      <p class="ex">Rien n’est publié sans votre validation, sauf si vous l’autorisez dans Réglages › Assistant IA. Publication réelle : comptes Instagram, Facebook, TikTok et fiche Google à connecter.</p>`;
    S.$$('textarea[data-p]', el).forEach(t => t.onchange = () => { db().upd('publications', t.dataset.p, { texte: t.value, parle_alcool: ALCOOL.test(t.value) }); S.rendre(); });
    S.$$('[data-ev]', el).forEach(b => b.onclick = () => { const p = db().get('publications', b.dataset.ev); db().upd('publications', p.id, { texte: p.texte.trim() + '\n' + MENTION_EVIN }); S.rendre(); });
    S.$$('[data-ok]', el).forEach(b => b.onclick = () => { const t = S.$(`textarea[data-p="${b.dataset.ok}"]`); db().upd('publications', b.dataset.ok, { texte: t.value, statut: 'validee', conforme_evin: true }); S.toast('Publication programmée (envoi réel quand les réseaux seront connectés)'); S.rendre(); });
    S.$$('[data-x]', el).forEach(b => b.onclick = () => { db().upd('publications', b.dataset.x, { statut: 'refusee' }); S.rendre(); });
    S.$('#mN').onclick = async () => { const plat = (db().all('elements_carte', e => e.visible && e.prix_ttc > 14)[0] || { nom: 'le plat du jour' }).nom; db().add('publications', { reseaux: ['instagram', 'facebook'], texte: await S.ia.texte('publication', { plat }), statut: 'proposee', propose_par_ia: true, prevue_le: new Date(Date.now() + 864e5).toISOString() }); S.rendre(); };
  }

  // ================================================================ Avis
  function vueAvis(el) {
    const A = db().all('avis').sort((a, b) => (b.publie_le || '').localeCompare(a.publie_le || '')), mois = new Date(Date.now() - 30 * 864e5).toISOString();
    const sans = A.filter(a => a.texte && !a.reponse_publiee), note = S.calc.noteGoogle(), recents = A.filter(a => a.publie_le >= mois);
    el.innerHTML = S.figs([['Note Google', isFinite(note) ? S.num(note, 1) + ' / 5' : '—'], ['Avis sur 30 jours', recents.length], ['Taux de réponse', S.pct(A.filter(a => a.reponse_publiee).length / (A.length || 1))], ['Demandes d’avis', db().all('demandes_avis').length, 'envoyées après le repas']]) +
      `<h2 class="sec">À répondre</h2>` + (sans.map(a => {
        const rep = db().all('reponses_avis', { avis_id: a.id }).pop();
        const tete = `<p style="margin:0"><b>${S.esc(a.source === 'google' ? 'Google' : 'Tripadvisor')} · ${a.note}/5 · ${S.esc(a.auteur)}</b> <small style="color:var(--mute)">${S.dd(a.publie_le.slice(0, 10))}</small></p><p style="margin:4px 0 10px">« ${S.esc(a.texte)} »</p>`;
        if (a.a_risque) return `<div class="alerts">${tete}<b>Avis à risque</b> (hygiène, santé ou accident) : l’assistant ne répond pas. À traiter vous-même, avec prudence ; conservez les éléments.<div class="acts"><span></span><button class="btn" data-traite="${a.id}">Marquer comme traité</button></div></div>`;
        return `<div class="note">${tete}${S.iaBloc('Réponse rédigée par l’assistant, ton « ' + db().reglage('ton', 'chaleureux') + ' »', `<textarea data-a="${a.id}" data-ia aria-label="Réponse à ${S.esc(a.auteur)}">${S.esc(rep ? rep.texte : '')}</textarea>`, `<button class="btn" data-autre="${a.id}">Autre proposition</button><button class="btn" data-court="${a.id}">Plus court</button><button class="btn main" data-pub="${a.id}">${S.icon('send')}Valider et publier</button>`)}</div>`;
      }).join('') || '<p class="note">Tous les avis ont une réponse.</p>') +
      `<p class="ex">Les demandes d’avis partent à tous les clients qui l’ont accepté, sans tri selon leur satisfaction. La suite ne crée ni n’achète jamais d’avis.</p>`;
    // propositions manquantes
    sans.filter(a => !a.a_risque && !db().all('reponses_avis', { avis_id: a.id }).length).forEach(async a => { db().add('reponses_avis', { avis_id: a.id, texte: await S.ia.texte('reponse_avis', a), propose_par_ia: true, statut: 'proposee' }); if (S.courant === 'avis') S.rendre(); });
    S.$$('[data-pub]', el).forEach(b => b.onclick = () => { const a = db().get('avis', b.dataset.pub), t = S.$(`textarea[data-a="${a.id}"]`).value, r = db().all('reponses_avis', { avis_id: a.id }).pop(); if (r) db().upd('reponses_avis', r.id, { texte: t, statut: 'publiee', publiee_le: new Date().toISOString() }); db().upd('avis', a.id, { reponse_publiee: true }); db().all('a_valider', x => x.module === 'avis' && x.statut === 'en_attente').slice(0, 1).forEach(x => db().upd('a_valider', x.id, { statut: 'valide', valide_le: new Date().toISOString() })); S.toast('Réponse publiée (simulé : API Google à brancher)'); S.rendre(); });
    S.$$('[data-court]', el).forEach(b => b.onclick = () => { const t = S.$(`textarea[data-a="${b.dataset.court}"]`); t.value = t.value.split('. ').slice(0, 2).join('. ').replace(/\.?$/, '. ') + db().reglage('signature', ''); });
    S.$$('[data-autre]', el).forEach(b => b.onclick = async () => { const a = db().get('avis', b.dataset.autre), t = S.$(`textarea[data-a="${a.id}"]`); t.value = (await S.ia.texte('reponse_avis', Object.assign({}, a, { note: a.note >= 4 ? 3 : 5 }))); t.setAttribute('data-ia', ''); });
    S.$$('[data-traite]', el).forEach(b => b.onclick = () => { db().upd('avis', b.dataset.traite, { reponse_publiee: true }); S.rendre(); });
  }
  S.validateurs.avis = () => { S.aller('avis'); return false; };

  S.module({ id: 'fideles', etat: { vue: 'clients' }, sous: 'Programme de fidélité, cartes cadeaux, campagnes', rendre: vueFideles });
  S.module({ id: 'macom', etat: {}, sous: 'Publications proposées par l’assistant · loi Évin vérifiée', rendre: vueMacom });
  S.module({ id: 'avis', etat: {}, sous: 'Réponses proposées, validées par vous · aucun faux avis', rendre: vueAvis });
})();
