/* Hygiène HACCP (températures, nettoyage, réception, étiquettes DLC, traçabilité / rappel de lot, non-conformités,
   registre et « mode contrôle sanitaire ») et Réservations (carnet, lien sans commission, plan de salle, garantie carte,
   allergies vers la cuisine). */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db;
  const jourDe = iso => iso.slice(0, 10) === S.today();
  const eqp = () => db().all('equipements_froid');

  // ================================================================ Hygiène
  function vueHygiene(el, st) {
    const v = st.vue || 'jour';
    el.innerHTML = `<div class="tools">${S.seg('vue', [['jour', 'Aujourd’hui'], ['tracabilite', 'Traçabilité'], ['nc', 'Non-conformités'], ['registre', 'Registre · contrôle sanitaire']], v)}</div><div id="hv"></div>`;
    ({ jour: hJour, tracabilite: hTrace, nc: hNC, registre: hRegistre })[v](S.$('#hv'), st);
  }
  function hJour(el) {
    const R = db().all('releves_temperature', r => jourDe(r.cree_le)), T = db().all('taches_nettoyage'), F = db().all('nettoyages_faits', { jour: S.today() });
    const nc = db().all('non_conformites', { statut: 'ouverte' }), dlc = db().all('lots', l => l.dlc && l.dlc <= S.addD(S.today(), 2));
    const dernier = db().all('releves_temperature').sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || ''))[0];
    el.innerHTML = S.figs([['Relevés du jour', R.length + ' / ' + eqp().length, '', R.length < eqp().length ? 'over' : ''], ['Nettoyage', F.length + ' / ' + T.filter(t => t.frequence === 'quotidienne').length], ['Non-conformités ouvertes', nc.length, '', nc.length ? 'over' : ''], ['DLC à 48 h', dlc.length, '', dlc.length ? 'over' : '']]) +
      (dernier ? `<p class="ex">Registre à jour · dernier relevé ${jourDe(dernier.cree_le) ? 'aujourd’hui' : 'le ' + S.dd(dernier.cree_le.slice(0, 10))} à ${S.hm(dernier.cree_le)} par ${S.esc(dernier.releve_par || '—')}</p>` : '') + `
      <div class="cols"><section>
        <h2 class="sec">Températures</h2>
        <form id="fT"><ul class="list">${eqp().map(e => { const r = R.filter(x => x.equipement_id === e.id).pop(); return `<li style="grid-template-columns:minmax(0,1fr) 120px"><div><span class="t">${S.esc(e.nom)}</span><small>entre ${e.min_c} et ${e.max_c} °C${r ? ' · relevé ' + S.hm(r.cree_le) + ' : ' + S.num(r.valeur) + ' °C' : ''}</small></div><input type="number" step="0.1" inputmode="decimal" name="${e.id}" placeholder="°C" aria-label="Température ${S.esc(e.nom)}"></li>`; }).join('')}</ul>
        <div class="g2">${S.champ('Relevé par', 'par', '', { select: db().all('salaries').map(s => s.nom) })}<div style="display:flex;align-items:flex-end"><button class="btn main" style="width:100%">${S.icon('therm')}Enregistrer les relevés</button></div></div></form>
        <h2 class="sec">Nettoyage du jour</h2>
        <ul class="list" id="net">${T.map(t => { const f = F.find(x => x.tache_id === t.id); return `<li><label style="display:flex;gap:10px;align-items:center;margin:0;color:var(--ink);font-size:16px;min-height:40px"><input type="checkbox" data-t="${t.id}"${f ? ' checked disabled' : ''}> ${S.esc(t.libelle)}</label><small>${f ? 'fait ' + S.hm(f.cree_le) + (f.fait_par ? ' · ' + S.esc(f.fait_par) : '') : t.frequence}</small></li>`; }).join('')}</ul>
      </section><section>
        <h2 class="sec">Réception et étiquettes</h2>
        <div class="note"><p style="margin:0 0 10px">Photographiez l’étiquette de chaque produit reçu : lot, DLC et fournisseur sont lus et enregistrés pour la traçabilité.</p><button class="btn main" id="hPh">${S.icon('photo')}Photo d’une étiquette produit</button></div>
        <h3>Étiquette DLC (préparation maison)</h3>
        <form id="fD">${S.champ('Produit préparé', 'produit', '', { req: true, ph: 'ex. Sauce Nantua' })}<div class="g2">${S.champ('Conservation (jours)', 'jours', 3, { type: 'number' })}${S.champ('Lot de matière première', 'lot', '', { select: [['', '—'], ...db().all('lots').map(l => [l.id, l.produit + ' · ' + l.numero_lot])] })}</div><div class="acts"><span></span><button class="btn">${S.icon('print')}Imprimer l’étiquette</button></div></form>
        ${dlc.length ? S.alerte('DLC dans les 48 h', dlc.map(l => S.esc(l.produit) + ' · lot ' + S.esc(l.numero_lot) + ' · ' + S.dd(l.dlc))) : ''}
      </section></div>`;
    S.$('#fT').onsubmit = e => {
      e.preventDefault(); const v = S.lireForm(e.target); let n = 0, ko = [];
      eqp().forEach(q => { const val = v[q.id]; if (val == null) return; const ok = val >= q.min_c && val <= q.max_c; db().add('releves_temperature', { equipement_id: q.id, valeur: val, conforme: ok, releve_par: v.par }); n++; if (!ok) ko.push(q.nom + ' à ' + S.num(val) + ' °C'); });
      ko.forEach(k => db().add('non_conformites', { description: k + ' (hors plage)', statut: 'ouverte' }));
      S.toast(n + ' relevé(s) enregistré(s)' + (ko.length ? ' · ' + ko.length + ' non conforme(s) : action corrective à noter' : '')); S.rendre();
    };
    S.$('#net').onchange = e => { const c = e.target.closest('[data-t]'); if (c && c.checked) { db().add('nettoyages_faits', { tache_id: c.dataset.t, jour: S.today(), fait_par: '' }); S.rendre(); } };
    S.$('#hPh').onclick = () => S.ia.prendre('etiquette_produit');
    S.$('#fD').onsubmit = e => { e.preventDefault(); const v = S.lireForm(e.target), now = new Date(), dlc = new Date(now.getTime() + v.jours * 864e5); const et = db().add('etiquettes_dlc', { produit: v.produit, prepare_le: now.toISOString(), dlc: dlc.toISOString(), lot_id: v.lot || null }); imprimerEtiquette(et); };
  }
  function imprimerEtiquette(et) {
    const lot = et.lot_id && db().get('lots', et.lot_id);
    S.ouvrir(`<div style="border:2px solid var(--ink);border-radius:10px;padding:14px;max-width:320px"><b style="font:700 28px 'Barlow Condensed',sans-serif">${S.esc(et.produit)}</b><p style="margin:6px 0">Préparé le ${S.dd(et.prepare_le.slice(0, 10))} à ${S.hm(et.prepare_le)}</p><p style="margin:6px 0;font-weight:700">À consommer avant le ${S.dd(et.dlc.slice(0, 10))} ${S.hm(et.dlc)}</p>${lot ? `<p class="ex">Lot matière : ${S.esc(lot.numero_lot)}</p>` : ''}<p class="ex">${S.esc(db().etab().nom)}</p></div>
      <div class="acts noprint"><button class="btn" data-fermer>Fermer</button><div class="g"><button class="btn main" onclick="print()">${S.icon('print')}Imprimer</button></div></div>`);
  }
  function hTrace(el, st) {
    const q = (st.q || '').toLowerCase(), L = db().all('lots').filter(l => !q || (l.produit + ' ' + l.numero_lot).toLowerCase().includes(q)).sort((a, b) => (b.recu_le || b.cree_le || '').localeCompare(a.recu_le || a.cree_le || ''));
    el.innerHTML = `<div class="tools"><input type="search" id="lq" placeholder="Chercher un produit ou un n° de lot" value="${S.esc(st.q || '')}" style="max-width:420px"><button class="btn main" id="hPh">${S.icon('photo')}Photo d’une étiquette produit</button></div>
      <ul class="list">${L.map(l => `<li data-id="${l.id}"><div><span class="t">${S.esc(l.produit)} · lot ${S.esc(l.numero_lot)}</span><small>reçu le ${S.dd((l.recu_le || l.cree_le || '').slice(0, 10))} · ${S.esc((db().get('fournisseurs', l.fournisseur_id) || {}).nom || '')} · DLC ${l.dlc ? S.dd(l.dlc) : '—'}${l.temperature_reception != null ? ' · ' + S.num(l.temperature_reception) + ' °C à réception' : ''}${l.lu_par_ia ? ' · lu par l’assistant' : ''}</small></div><div class="b"><button class="btn warn" data-r>Rappel de lot</button></div></li>`).join('') || S.vide('Aucun lot.')}</ul>`;
    const i = S.$('#lq'); i.oninput = () => { st.q = i.value; clearTimeout(hTrace.t); hTrace.t = setTimeout(() => { S.rendre(); const j = S.$('#lq'); j.focus(); j.setSelectionRange(j.value.length, j.value.length); }, 250); };
    S.$('#hPh').onclick = () => S.ia.prendre('etiquette_produit');
    S.$$('[data-r]', el).forEach(b => b.onclick = () => rappel(db().get('lots', b.closest('li').dataset.id)));
  }
  function rappel(l) {
    const fiches = db().all('ingredients_fiche', { article_id: l.article_id }).map(i => db().get('fiches_techniques', i.fiche_id)).filter(Boolean);
    const plats = fiches.map(f => db().get('articles', f.article_id)).filter(Boolean);
    const vendus = db().all('ventes', v => plats.some(p => p.id === v.article_id) && v.jour >= (l.recu_le || l.cree_le || '').slice(0, 10)).reduce((a, v) => a + v.quantite, 0);
    const etiq = db().all('etiquettes_dlc', { lot_id: l.id });
    const sh = S.ouvrir(`<h2 id="sheet-t">Rappel du lot ${S.esc(l.numero_lot)}</h2><p class="lead">${S.esc(l.produit)} · reçu le ${S.dd((l.recu_le || l.cree_le || '').slice(0, 10))}</p>
      <ul><li>Plats concernés : ${plats.length ? S.esc(plats.map(p => p.nom).join(', ')) : 'aucune fiche technique'}</li><li>Portions vendues depuis la réception : ${S.num(vendus)}</li><li>Préparations étiquetées avec ce lot : ${etiq.length ? S.esc(etiq.map(e => e.produit).join(', ')) : 'aucune'}</li></ul>
      <p class="note">À faire : retirer le produit et les préparations, les isoler et les identifier « rappel », prévenir le fournisseur, conserver les preuves. En cas de risque pour les clients, prévenir la DDPP.</p>
      <div class="acts"><button class="btn" data-fermer>Fermer</button><div class="g"><button class="btn main" id="ok">Ouvrir une non-conformité</button></div></div>`);
    sh.querySelector('#ok').onclick = () => { db().add('non_conformites', { description: 'Rappel du lot ' + l.numero_lot + ' (' + l.produit + ')', statut: 'ouverte' }); S.fermer(); S.toast('Non-conformité ouverte'); S.rendre(); };
  }
  function hNC(el) {
    const N = db().all('non_conformites').sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || ''));
    el.innerHTML = `<div class="tools"><span></span><button class="btn main" id="nN">${S.icon('plus')}Nouvelle non-conformité</button></div><ul class="list">${N.map(n => `<li data-id="${n.id}"><div><span class="t">${S.esc(n.description)}</span><small>${S.dd(n.cree_le.slice(0, 10))}${n.action_corrective ? ' · action : ' + S.esc(n.action_corrective) : ''}</small></div><div class="b">${n.statut === 'ouverte' ? '<button class="btn main" data-t>Traiter</button>' : '<span class="tag">traitée</span>'}</div></li>`).join('') || S.vide('Aucune non-conformité.')}</ul>`;
    const form = n => { const sh = S.ouvrir(`<h2 id="sheet-t">${n ? 'Traiter la non-conformité' : 'Nouvelle non-conformité'}</h2><form id="fN">${S.champ('Constat', 'description', n ? n.description : '', { area: true, req: true })}${S.champ('Action corrective', 'action_corrective', n ? n.action_corrective || '' : '', { area: true })}<div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Enregistrer</button></div></div></form>`); sh.querySelector('#fN').onsubmit = e => { e.preventDefault(); const v = S.lireForm(sh); v.statut = v.action_corrective ? 'traitee' : 'ouverte'; if (n) db().upd('non_conformites', n.id, v); else db().add('non_conformites', v); S.fermer(); S.rendre(); }; };
    S.$('#nN').onclick = () => form(null);
    S.$$('[data-t]', el).forEach(b => b.onclick = () => form(db().get('non_conformites', b.closest('li').dataset.id)));
  }
  function hRegistre(el) {
    const d30 = new Date(Date.now() - 30 * 864e5).toISOString(), R = db().all('releves_temperature', r => r.cree_le >= d30).sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || ''));
    const e = db().etab();
    el.innerHTML = `<div class="tools"><p class="ex" style="margin:0">Mode contrôle sanitaire : tout le registre en lecture seule, prêt à montrer ou imprimer.</p><button class="btn main" onclick="print()">${S.icon('print')}Imprimer le registre</button></div>
      <h2 class="sec">${S.esc(e.nom)} · registre HACCP (30 jours)</h2>
      <h3>Relevés de température</h3><div class="scroll"><table class="rec"><thead><tr><th>Date</th><th class="l">Équipement</th><th>Valeur</th><th class="l">Conforme</th><th class="l">Par</th></tr></thead><tbody>${R.map(r => `<tr><td>${S.dd(r.cree_le.slice(0, 10))} ${S.hm(r.cree_le)}</td><td class="l">${S.esc((db().get('equipements_froid', r.equipement_id) || {}).nom)}</td><td>${S.num(r.valeur)} °C</td><td class="l ${r.conforme ? '' : 'over'}">${r.conforme ? 'oui' : 'non'}</td><td class="l">${S.esc(r.releve_par || '')}</td></tr>`).join('')}</tbody></table></div>
      <h3>Nettoyage</h3><ul class="list">${db().all('nettoyages_faits').slice(-30).reverse().map(n => `<li><div>${S.esc((db().get('taches_nettoyage', n.tache_id) || {}).libelle)}</div><small>${S.dd(n.jour)}</small></li>`).join('') || S.vide('—')}</ul>
      <h3>Réceptions et lots</h3><ul class="list">${db().all('lots').map(l => `<li><div>${S.esc(l.produit)} · lot ${S.esc(l.numero_lot)}</div><small>reçu ${S.dd((l.recu_le || l.cree_le || '').slice(0, 10))} · DLC ${l.dlc ? S.dd(l.dlc) : '—'} · ${l.temperature_reception != null ? S.num(l.temperature_reception) + ' °C' : ''}</small></li>`).join('')}</ul>
      <h3>Non-conformités et actions correctives</h3><ul class="list">${db().all('non_conformites').map(n => `<li><div>${S.esc(n.description)}</div><small>${S.esc(n.action_corrective || 'en cours')}</small></li>`).join('') || S.vide('—')}</ul>
      <p class="note"><b>Plan de maîtrise sanitaire</b> : document à joindre (modèle à rédiger et À FAIRE VALIDER par un professionnel de l’hygiène).</p>`;
  }
  S.ia.formulaires.etiquette_produit = r => {
    S.aller('hygiene');
    const four = db().all('fournisseurs').find(f => f.nom.toLowerCase().startsWith(String(r.fournisseur || '').toLowerCase().split(' ')[0]));
    const art = db().all('articles', a => a.type === 'produit').find(a => a.nom.toLowerCase() === String(r.produit).toLowerCase());
    const sh = S.ouvrir(`<h2 id="sheet-t">Réception · étiquette lue</h2>${S.ia.avertissementExemple(r)}<p class="lead"><span class="v-ia">${S.icon('ia')} Champs en bleu remplis par l’assistant.</span></p>
      <form id="fL"><div class="g2">${S.champ('Produit', 'produit', r.produit, { ia: true })}${S.champ('N° de lot', 'numero_lot', r.numero_lot, { ia: true })}</div><div class="g3">${S.champ('DLC', 'dlc', r.dlc, { type: 'date', ia: true })}${S.champ('Fournisseur', 'fournisseur_id', four ? four.id : '', { select: [['', '—'], ...db().all('fournisseurs').map(f => [f.id, f.nom])], ia: !!four })}${S.champ('Température (°C)', 'temperature_reception', r.temperature, { type: 'number', step: '0.1', ia: true })}</div>
      <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Enregistrer la réception</button></div></div></form>`);
    sh.querySelector('#fL').onsubmit = e => { e.preventDefault(); const v = S.lireForm(sh); db().add('lots', Object.assign(v, { article_id: art ? art.id : null, fournisseur_id: v.fournisseur_id || null, conforme: true, recu_le: new Date().toISOString(), lu_par_ia: true, exemple: !!r.exemple })); S.fermer(); S.toast('Lot enregistré pour la traçabilité'); S.rendre(); };
  };

  // ================================================================ Réservations
  function vueResa(el, st) {
    const v = st.vue || 'carnet'; st.jour = st.jour || S.today();
    el.innerHTML = `<div class="tools">${S.seg('vue', [['carnet', 'Carnet'], ['plan', 'Plan de salle'], ['lien', 'Lien de réservation']], v)}${v !== 'lien' ? `<div class="g"><button class="btn" id="rP" aria-label="Jour précédent">${S.icon('back')}</button><b style="align-self:center;font:700 20px 'Barlow Condensed',sans-serif;min-width:9em;text-align:center">${S.dLong(st.jour)}</b><button class="btn" id="rN" aria-label="Jour suivant">${S.icon('next')}</button><button class="btn main" id="rA">${S.icon('plus')}Nouvelle réservation</button></div>` : ''}</div><div id="rv"></div>`;
    if (v !== 'lien') { S.$('#rP').onclick = () => { st.jour = S.addD(st.jour, -1); S.rendre(); }; S.$('#rN').onclick = () => { st.jour = S.addD(st.jour, 1); S.rendre(); }; S.$('#rA').onclick = () => ficheResa({ debut: st.jour + 'T19:30', couverts: 2, statut: 'confirmee', source: 'telephone' }); }
    ({ carnet: rCarnet, plan: rPlan, lien: rLien })[v](S.$('#rv'), st);
  }
  const resasDu = j => db().all('reservations', r => r.debut.slice(0, 10) === j && r.statut !== 'annulee').sort((a, b) => (a.debut || '').localeCompare(b.debut || ''));
  const service = r => new Date(r.debut).getHours() < 16 ? 'midi' : 'soir';
  function rCarnet(el, st) {
    const L = resasDu(st.jour), places = db().all('tables_salle').reduce((a, t) => a + t.places, 0);
    const cv = s => L.filter(r => service(r) === s).reduce((a, r) => a + r.couverts, 0);
    el.innerHTML = S.figs([['Midi', cv('midi') + ' couverts', 'sur ' + places + ' places'], ['Soir', cv('soir') + ' couverts', 'sur ' + places + ' places'], ['Allergies signalées', L.filter(r => r.allergies).length, 'transmises à la cuisine'], ['Acomptes', S.eur(L.reduce((a, r) => a + r.acompte_centimes / 100, 0))]]) +
      ['midi', 'soir'].map(s => `<h3>${s === 'midi' ? 'Midi' : 'Soir'}</h3><ul class="list">${L.filter(r => service(r) === s).map(r => `<li data-id="${r.id}"><div><span class="t">${S.hm(r.debut)} · ${S.esc(r.nom)} · ${r.couverts} pers.</span><small>${S.esc((db().get('tables_salle', r.table_id) || {}).nom || 'table à attribuer')} · ${{ lien: 'lien de réservation', telephone: 'téléphone', google: 'Google', sur_place: 'sur place' }[r.source]}${r.garantie_carte ? ' · carte en garantie' : ''}${r.acompte_centimes ? ' · acompte ' + S.eur2(r.acompte_centimes / 100) : ''}${r.allergies ? ` · <b class="over">allergies : ${S.esc(r.allergies)}</b>` : ''}</small></div>
        <div class="b">${r.statut === 'confirmee' ? '<button class="btn" data-s="no_show">Absent</button><button class="btn main" data-s="arrivee">Arrivé</button>' : `<span class="tag">${{ arrivee: 'à table', terminee: 'terminée', no_show: 'absent' }[r.statut]}</span>`}<button class="btn" data-m aria-label="Modifier">Modifier</button></div></li>`).join('') || S.vide('Aucune réservation.')}</ul>`).join('');
    S.$$('[data-s]', el).forEach(b => b.onclick = () => { db().upd('reservations', b.closest('li').dataset.id, { statut: b.dataset.s }); S.rendre(); });
    S.$$('[data-m]', el).forEach(b => b.onclick = () => ficheResa(db().get('reservations', b.closest('li').dataset.id)));
  }
  function rPlan(el, st) {
    st.service = st.service || (new Date().getHours() < 16 ? 'midi' : 'soir');
    const L = resasDu(st.jour).filter(r => service(r) === st.service), cmd = db().all('caisse_commandes', { statut: 'ouverte' });
    el.innerHTML = `<div class="tools">${S.seg('service', [['midi', 'Midi'], ['soir', 'Soir']], st.service)}<span class="ex">Réservée · occupée (table ouverte en caisse) · libre</span></div>
      <div class="plan">${db().all('tables_salle').map(t => { const r = L.find(x => x.table_id === t.id), o = st.jour === S.today() && cmd.find(c => c.table_nom === t.nom); return `<button class="${o ? 'occ' : r ? 'res' : ''}" data-t="${t.id}">${S.esc(t.nom)}<small>${t.places} places</small><small>${o ? 'occupée' : r ? S.hm(r.debut) + ' · ' + S.esc(r.nom) + ' (' + r.couverts + ')' : 'libre'}</small></button>`; }).join('')}</div>`;
    S.$$('[data-t]', el).forEach(b => b.onclick = () => { const r = L.find(x => x.table_id === b.dataset.t); if (r) ficheResa(r); else ficheResa({ debut: st.jour + (st.service === 'midi' ? 'T12:00' : 'T19:30'), couverts: 2, table_id: b.dataset.t, statut: 'confirmee', source: 'sur_place' }); });
  }
  function rLien(el) {
    const e = db().etab(), slug = db().etabId.slice(0, 8);
    el.innerHTML = `<div class="note"><p style="margin-top:0"><b>Réservation sans commission</b> : le lien se place sur votre fiche Google, votre site et vos réseaux. Les réservations arrivent directement dans le carnet.</p><p style="margin-bottom:0">Adresse prévue : <b>https://resa.&lt;domaine de la suite&gt;/${S.esc(slug)}</b> (active à la mise en ligne)</p></div>
      <form id="fRL"><div class="g3">${S.champ('Couverts max. par créneau', 'resa_max', db().reglage('resa_max', 30), { type: 'number' })}${S.champ('Carte en garantie à partir de', 'resa_garantie_des', db().reglage('resa_garantie_des', 6), { type: 'number' })}${S.champ('Frais de non-présentation (€ / pers.)', 'resa_noshow', db().reglage('resa_noshow', 15), { type: 'number' })}</div>
      <div class="acts"><span class="ex" style="margin:0">Garantie carte et acomptes : Stripe en mode test, clés à fournir.</span><button class="btn main">Enregistrer</button></div></form>`;
    S.$('#fRL').onsubmit = ev => { ev.preventDefault(); const v = S.lireForm(ev.target); Object.entries(v).forEach(([k, x]) => db().setReglage(k, x)); S.toast('Réglages enregistrés'); };
    void e;
  }
  function ficheResa(r) {
    const neuf = !r.id, d = new Date(r.debut), loc = r.debut.length <= 16 ? r.debut : S.ds(d) + 'T' + S.pad(d.getHours()) + ':' + S.pad(d.getMinutes());
    const sh = S.ouvrir(`<h2 id="sheet-t">${neuf ? 'Nouvelle réservation' : S.esc(r.nom)}</h2><form id="fR">
      <div class="g2">${S.champ('Nom', 'nom', r.nom || '', { req: true })}${S.champ('Téléphone', 'telephone', r.telephone || '', { type: 'tel' })}</div>
      <div class="g3">${S.champ('Date et heure', 'debut', loc, { type: 'datetime-local' })}${S.champ('Couverts', 'couverts', r.couverts, { type: 'number' })}${S.champ('Table', 'table_id', r.table_id || '', { select: [['', 'à attribuer'], ...db().all('tables_salle').map(t => [t.id, t.nom + ' (' + t.places + ')'])] })}</div>
      ${S.champ('Allergies / régimes (transmis à la cuisine)', 'allergies', r.allergies || '')}
      <div class="g3">${S.champ('Origine', 'source', r.source, { select: [['telephone', 'Téléphone'], ['lien', 'Lien de réservation'], ['google', 'Google'], ['sur_place', 'Sur place']] })}${S.champ('Acompte (€)', 'acompte', (r.acompte_centimes || 0) / 100, { type: 'number', step: '0.5' })}<div><label>Garantie</label><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="garantie_carte"${r.garantie_carte ? ' checked' : ''}> Carte en garantie</label></div></div>
      <div class="acts">${neuf ? '<button type="button" class="btn" data-fermer>Annuler</button>' : '<button type="button" class="btn warn" id="rX">Annuler la réservation</button>'}<div class="g"><button class="btn main">Enregistrer</button></div></div></form>`);
    sh.querySelector('#fR').onsubmit = e => { e.preventDefault(); const v = S.lireForm(sh); v.debut = new Date(v.debut).toISOString(); v.acompte_centimes = Math.round((v.acompte || 0) * 100); delete v.acompte; v.table_id = v.table_id || null; if (neuf) db().add('reservations', Object.assign({ statut: 'confirmee' }, v)); else db().upd('reservations', r.id, v); S.fermer(); S.toast('Réservation enregistrée'); S.rendre(); };
    const x = sh.querySelector('#rX'); if (x) x.onclick = () => { db().upd('reservations', r.id, { statut: 'annulee' }); S.fermer(); S.rendre(); };
  }

  S.module({ id: 'hygiene', etat: { vue: 'jour' }, sous: 'HACCP : températures, nettoyage, réception, traçabilité, registre', rendre: vueHygiene });
  S.module({ id: 'reservations', etat: { vue: 'carnet' }, sous: 'Carnet, plan de salle, lien de réservation sans commission', rendre: vueResa });
})();
