/* Devis et événements (devis depuis la carte, acompte ou arrhes, TVA 10/20 %) et
   Compta (envoi mensuel au cabinet, TVA, trésorerie à 30/60/90 jours, ticket Z par photo). */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db, C = () => S.calc;
  const r2 = x => Math.round(x * 100) / 100;

  // ================================================================ Devis
  const totaux = L => { const tva = {}; let ht = 0; L.forEach(l => { const m = l.quantite * l.prix_unitaire_ht; ht += m; tva[l.taux_tva] = (tva[l.taux_tva] || 0) + m * l.taux_tva / 100; }); const t = Object.values(tva).reduce((a, x) => a + x, 0); return { ht: r2(ht), tva, ttc: r2(ht + t) }; };
  const STATUTS = { brouillon: 'brouillon', envoye: 'envoyé', signe: 'signé', refuse: 'refusé', facture: 'facturé' };
  function vueDevis(el) {
    const D = db().all('devis').sort((a, b) => (b.date_evenement || '').localeCompare(a.date_evenement || ''));
    el.innerHTML = S.figs([['Devis en cours', D.filter(d => d.statut === 'envoye').length], ['Signés à venir', D.filter(d => d.statut === 'signe' && d.date_evenement >= S.today()).length], ['Montant signé (TTC)', S.eur(D.filter(d => ['signe', 'facture'].includes(d.statut)).reduce((a, d) => a + d.total_ttc, 0))]]) +
      `<div class="tools"><h2 class="sec" style="margin:0">Devis et événements</h2><button class="btn main" id="dN">${S.icon('plus')}Nouveau devis</button></div>
      <ul class="list">${D.map(d => `<li data-id="${d.id}"><div><span class="t">${S.esc(d.numero)} · ${S.esc(d.objet || '')}</span><small>${S.esc((db().get('clients', d.client_id) || {}).nom || '')} · ${d.date_evenement ? S.dLong(d.date_evenement) : ''} · ${d.couverts || '?'} couverts${d.exemple ? ' · exemple' : ''}</small></div><div class="b"><b style="font:700 20px 'Barlow Condensed',sans-serif;align-self:center">${S.eur2(d.total_ttc)}</b><span class="tag${d.statut === 'refuse' ? ' warn' : ''}">${STATUTS[d.statut]}</span><button class="btn" data-o>Ouvrir</button></div></li>`).join('') || S.vide('Aucun devis.')}</ul>
      <p class="ex">Acompte : engagement ferme des deux côtés. Arrhes : chacun peut se dédire (le client perd les arrhes, le restaurant les rembourse au double). TVA : 10 % sur la nourriture et les boissons sans alcool, 20 % sur l’alcool.</p>`;
    S.$('#dN').onclick = () => ficheDevis({ numero: 'DEV-' + S.today().slice(0, 4) + '-' + String(db().all('devis').length + 15).padStart(3, '0'), statut: 'brouillon', versement: 'acompte', versement_pct: 30, couverts: 20, date_evenement: S.addD(S.today(), 21) }, []);
    S.$$('[data-o]', el).forEach(b => { const d = db().get('devis', b.closest('li').dataset.id); b.onclick = () => ficheDevis(d, db().all('lignes_devis', { devis_id: d.id }).map(l => Object.assign({}, l))); });
  }
  function ficheDevis(d, L) {
    const elts = db().all('elements_carte', e => e.visible);
    const dessiner = () => {
      const t = totaux(L), vers = r2(t.ttc * (d.versement_pct || 0) / 100);
      const sh = S.ouvrir(`<h2 id="sheet-t">Devis ${S.esc(d.numero)}</h2><form id="fD">
        <div class="g2">${S.champ('Client', 'client_id', d.client_id || '', { select: [['', '—'], ...db().all('clients').map(c => [c.id, c.nom])] })}${S.champ('Objet', 'objet', d.objet || '', { ph: 'ex. Anniversaire, privatisation' })}</div>
        <div class="g3">${S.champ('Date', 'date_evenement', d.date_evenement || '', { type: 'date' })}${S.champ('Couverts', 'couverts', d.couverts || '', { type: 'number' })}${S.champ('Versement', 'versement', d.versement, { select: [['acompte', 'Acompte'], ['arrhes', 'Arrhes']] })}</div>
        ${S.champ('Pourcentage du versement', 'versement_pct', d.versement_pct, { type: 'number' })}</form>
        <h3>Lignes</h3><div id="ld">${L.map((l, i) => `<div class="g3" style="grid-template-columns:minmax(0,2fr) 80px 110px 90px">${S.champ('Libellé', 'l' + i, l.libelle)}${S.champ('Qté', 'q' + i, l.quantite, { type: 'number' })}${S.champ('Prix HT', 'p' + i, l.prix_unitaire_ht, { type: 'number', step: '0.01' })}${S.champ('TVA', 't' + i, l.taux_tva, { select: [[10, '10 %'], [20, '20 %'], [5.5, '5,5 %']] })}</div>`).join('')}</div>
        <div class="g2"><div>${S.champ('Ajouter depuis la carte', 'depuis', '', { select: [['', 'Choisir un plat ou une boisson'], ...elts.map(e => [e.id, e.nom + ' · ' + S.eur2(e.prix_ttc)])] })}</div><div style="display:flex;align-items:flex-end"><button type="button" class="btn" id="lib" style="width:100%">+ Ligne libre</button></div></div>
        <table class="rec" style="margin-top:12px"><tbody><tr><td>Total HT</td><td>${S.eur2(t.ht)}</td></tr>${Object.entries(t.tva).map(([k, v]) => `<tr><td>TVA ${S.num(+k)} %</td><td>${S.eur2(v)}</td></tr>`).join('')}<tr><td><b>Total TTC</b></td><td><b>${S.eur2(t.ttc)}</b></td></tr><tr><td>${d.versement === 'arrhes' ? 'Arrhes' : 'Acompte'} (${d.versement_pct} %)</td><td>${S.eur2(vers)}</td></tr></tbody></table>
        <div class="acts"><button class="btn" id="imp">${S.icon('print')}Imprimer</button><div class="g">${d.id && d.statut === 'envoye' ? '<button class="btn" id="ref">Refusé</button><button class="btn" id="sig">Signé</button>' : ''}<button class="btn main" id="ok">${d.id ? 'Enregistrer' : 'Enregistrer et marquer envoyé'}</button></div></div>`, { wide: true });
      const lire = () => { Object.assign(d, S.lireForm(sh.querySelector('#fD'))); L.forEach((l, i) => { l.libelle = sh.querySelector('[name=l' + i + ']').value; l.quantite = +sh.querySelector('[name=q' + i + ']').value || 0; l.prix_unitaire_ht = +sh.querySelector('[name=p' + i + ']').value || 0; l.taux_tva = +sh.querySelector('[name=t' + i + ']').value; }); };
      S.$$('input,select', sh).forEach(i => { if (i.name !== 'depuis') i.onchange = () => { lire(); dessiner(); }; });
      sh.querySelector('[name=depuis]').onchange = e => { lire(); const x = db().get('elements_carte', e.target.value); if (!x) return; const a = db().get('articles', x.article_id) || { taux_tva: 10 }; L.push({ libelle: x.nom, quantite: d.couverts || 1, prix_unitaire_ht: r2(x.prix_ttc / (1 + a.taux_tva / 100)), taux_tva: a.taux_tva }); dessiner(); };
      sh.querySelector('#lib').onclick = () => { lire(); L.push({ libelle: '', quantite: 1, prix_unitaire_ht: 0, taux_tva: 10 }); dessiner(); };
      const save = statut => { lire(); const t2 = totaux(L), row = { client_id: d.client_id || null, objet: d.objet, date_evenement: d.date_evenement || null, couverts: +d.couverts || null, versement: d.versement, versement_pct: +d.versement_pct, numero: d.numero, total_ht: t2.ht, total_ttc: t2.ttc, statut: statut || d.statut };
        if (d.id) db().upd('devis', d.id, row); else Object.assign(d, db().add('devis', row));
        db().all('lignes_devis', { devis_id: d.id }).forEach(l => db().del('lignes_devis', l.id)); L.forEach(l => db().add('lignes_devis', { devis_id: d.id, libelle: l.libelle, quantite: l.quantite, prix_unitaire_ht: l.prix_unitaire_ht, taux_tva: l.taux_tva })); };
      sh.querySelector('#ok').onclick = () => { save(d.id ? null : 'envoye'); S.fermer(); S.toast('Devis enregistré'); S.rendre(); };
      sh.querySelector('#imp').onclick = () => { lire(); window.print(); };
      const sg = sh.querySelector('#sig'); if (sg) sg.onclick = () => { save('signe'); db().emettre('devis.signe', 'devis', { devis_id: d.id, date: d.date_evenement, couverts: d.couverts, texte: 'Devis ' + d.numero + ' signé', detail: 'Besoins transmis au Planning, ' + d.versement + ' à encaisser' }); S.fermer(); S.toast('Devis signé : renfort proposé dans le Planning'); S.rendre(); };
      const rf = sh.querySelector('#ref'); if (rf) rf.onclick = () => { save('refuse'); S.fermer(); S.rendre(); };
    };
    dessiner();
  }

  // ================================================================ Compta
  const moisPrec = () => { const d = S.pd(S.today()); d.setDate(1); d.setMonth(d.getMonth() - 1); return S.ds(d).slice(0, 7); };
  const finMois = m => { const [y, mm] = m.split('-').map(Number); return S.ds(new Date(y, mm, 0)); };
  function synthese(m) {
    const a = m + '-01', b = finMois(m), V = db().all('ventes', v => v.jour >= a && v.jour <= b), tva = {};
    V.forEach(v => { tva[v.taux_tva] = tva[v.taux_tva] || { ht: 0, ttc: 0 }; tva[v.taux_tva].ht += v.montant_ht; tva[v.taux_tva].ttc += v.montant_ttc; });
    const F = db().all('factures_achat', f => (f.date_facture || '') >= a && (f.date_facture || '') <= b && f.statut !== 'litige');
    const masse = db().all('creneaux', c => c.jour >= a && c.jour <= b && !c.propose_par_ia).reduce((s, c) => s + C().coutCreneau(c), 0);
    return { a, b, ca_ht: V.reduce((s, v) => s + v.montant_ht, 0), ca_ttc: V.reduce((s, v) => s + v.montant_ttc, 0), tva, factures: F, achats_ht: F.reduce((s, f) => s + f.total_ht, 0), masse };
  }
  function vueCompta(el, st) {
    st.mois = st.mois || S.today().slice(0, 7);
    const s = synthese(st.mois), pm = moisPrec(), env = db().all('exports_compta', { periode: pm })[0];
    const cab = db().reglage('cabinet', { nom: '', email: '' });
    el.innerHTML = `<div class="tools"><div class="g"><button class="btn" id="mP" aria-label="Mois précédent">${S.icon('back')}</button><b style="align-self:center;font:700 22px 'Barlow Condensed',sans-serif;min-width:8em;text-align:center">${S.MOIS[+st.mois.slice(5) - 1]} ${st.mois.slice(0, 4)}</b><button class="btn" id="mN" aria-label="Mois suivant">${S.icon('next')}</button></div><button class="btn" id="zPh">${S.icon('photo')}Ticket Z par photo</button></div>
      ${S.figs([['CA HT', S.eur(s.ca_ht)], ['TVA collectée', S.eur(s.ca_ttc - s.ca_ht), Object.entries(s.tva).map(([k, v]) => S.num(+k) + ' % : ' + S.eur(v.ttc - v.ht)).join(' · ')], ['Achats HT', S.eur(s.achats_ht), s.factures.length + ' facture(s)'], ['Masse salariale', S.eur(s.masse), s.ca_ht ? S.pct(s.masse / s.ca_ht) + ' du CA' : '']])}
      <div class="cols"><section>
        <h2 class="sec">Trésorerie à 30, 60 et 90 jours</h2><div id="treso"></div>
      </section><section>
        <h2 class="sec">Envoi mensuel au cabinet</h2>
        <div class="note"><p style="margin-top:0">${S.MOIS[+pm.slice(5) - 1]} ${pm.slice(0, 4)} : ventes et TVA (clôtures Z), factures d’achat, variables de paie.</p>
        <p>${cab.email ? 'Cabinet : <b>' + S.esc(cab.nom || '') + '</b> · ' + S.esc(cab.email) : '<span class="over">Adresse du cabinet à renseigner (Réglages › Connexions).</span>'} · envoi automatique le ${db().reglage('jour_envoi', 5)} du mois.</p>
        <p style="margin-bottom:0">${env ? 'Envoyé le ' + S.dd(env.envoye_le.slice(0, 10)) : 'Pas encore envoyé.'}</p></div>
        <div class="acts"><button class="btn" id="csv">${S.icon('dl')}Télécharger l’export</button><div class="g"><button class="btn main" id="env"${cab.email ? '' : ' disabled'}>${S.icon('send')}Envoyer au cabinet</button></div></div>
      </section></div>`;
    S.$('#mP').onclick = () => { const d = S.pd(st.mois + '-01'); d.setMonth(d.getMonth() - 1); st.mois = S.ds(d).slice(0, 7); S.rendre(); };
    S.$('#mN').onclick = () => { const d = S.pd(st.mois + '-01'); d.setMonth(d.getMonth() + 1); st.mois = S.ds(d).slice(0, 7); S.rendre(); };
    S.$('#zPh').onclick = () => S.ia.prendre('ticket_z');
    S.$('#csv').onclick = () => S.telecharger('export-compta-' + pm + '.csv', exportCSV(pm), 'text/csv');
    S.$('#env').onclick = () => { const x = synthese(pm); db().add('exports_compta', { periode: pm, statut: 'envoye', envoye_le: new Date().toISOString(), contenu: { ca_ht: x.ca_ht, achats_ht: x.achats_ht, masse: x.masse } }); S.toast('Export envoyé au cabinet (envoi simulé : e-mail non branché)'); S.rendre(); };
    tresorerie(S.$('#treso'));
  }
  function tresorerie(el) {
    const solde = +db().reglage('tresorerie_solde', 18000), fixes = +db().reglage('charges_fixes', 6500);
    let s28 = 0; for (let i = 1; i <= 28; i++) s28 += C().caJour(S.addD(S.today(), -i));
    const caJ = s28 / 28, masseMois = db().all('creneaux', c => c.jour > S.addD(S.today(), -28) && c.jour <= S.today()).reduce((a, c) => a + C().coutCreneau(c), 0) * 30 / 28;
    const achats = C().foodCost(28);
    const proj = n => { const fac = db().all('factures_achat', f => f.statut !== 'payee' && f.echeance && f.echeance <= S.addD(S.today(), n)).reduce((a, f) => a + f.total_ttc, 0); const enc = caJ * n, dec = fac + (isFinite(achats) ? caJ / 1.1 * achats * n : 0) + masseMois * n / 30 + fixes * n / 30; return { enc, dec, solde: solde + enc - dec }; };
    const P = [30, 60, 90].map(n => [n, proj(n)]), max = Math.max(solde, ...P.map(([, p]) => Math.abs(p.solde)));
    el.innerHTML = `<ul class="list">${P.map(([n, p]) => `<li><div><span class="t">À ${n} jours : <span class="${p.solde < 0 ? 'over' : ''}">${S.eur(p.solde)}</span></span><small>encaissements ${S.eur(p.enc)} · décaissements ${S.eur(p.dec)}</small><div class="bar"><i class="${p.solde < 0 ? 'w' : ''}" style="width:${Math.min(100, Math.abs(p.solde) / max * 100)}%"></i></div></div></li>`).join('')}</ul>
      <form id="fT" class="g2">${S.champ('Solde bancaire aujourd’hui (€)', 'tresorerie_solde', solde, { type: 'number' })}${S.champ('Charges fixes mensuelles (€)', 'charges_fixes', fixes, { type: 'number' })}</form>
      <p class="ex">Projection : CA moyen des 28 derniers jours, factures à échéance, achats selon le food cost, masse salariale du planning, charges fixes. Estimation, pas un conseil financier.</p>`;
    S.$$('#fT input', el).forEach(i => i.onchange = () => { db().setReglage(i.name, +i.value); S.rendre(); });
  }
  function exportCSV(m) {
    const s = synthese(m), L = [['type', 'date', 'piece', 'libelle', 'taux_tva', 'montant_ht', 'montant_tva', 'montant_ttc']];
    const parJour = {}; db().all('ventes', v => v.jour >= s.a && v.jour <= s.b).forEach(v => { const k = v.jour + '|' + v.taux_tva; parJour[k] = parJour[k] || { ht: 0, ttc: 0 }; parJour[k].ht += v.montant_ht; parJour[k].ttc += v.montant_ttc; });
    Object.entries(parJour).sort().forEach(([k, v]) => { const [j, t] = k.split('|'); L.push(['vente', j, 'Z ' + j, 'Ventes du jour', t, r2(v.ht), r2(v.ttc - v.ht), r2(v.ttc)]); });
    s.factures.forEach(f => L.push(['achat', f.date_facture, f.numero, (db().get('fournisseurs', f.fournisseur_id) || {}).nom, '', f.total_ht, r2(f.total_ttc - f.total_ht), f.total_ttc]));
    db().all('salaries').forEach(e => { const h = db().all('creneaux', c => c.salarie_id === e.id && c.jour >= s.a && c.jour <= s.b && !c.propose_par_ia).reduce((a, c) => a + C().heuresCreneau(c), 0); if (h) L.push(['paie', s.b, 'variables', e.nom + ' : ' + S.hf(h), '', '', '', '']); });
    return '﻿' + L.map(r => r.map(x => '"' + String(x ?? '').replace(/"/g, '""') + '"').join(';')).join('\n');
  }
  S.ia.formulaires.ticket_z = r => {
    S.aller('compta');
    const sh = S.ouvrir(`<h2 id="sheet-t">Ticket Z lu</h2>${S.ia.avertissementExemple(r)}<p class="lead"><span class="v-ia">${S.icon('ia')} Montants lus par l’assistant (en bleu).</span> Pour un restaurant qui garde sa caisse.</p>
      <form id="fZ">${S.champ('Journée', 'jour', r.jour, { type: 'date', ia: true })}${(r.tva || []).map((t, i) => `<div class="g2">${S.champ('Taux de TVA', 'tx' + i, t.taux, { type: 'number', ia: true })}${S.champ('Montant TTC', 'ttc' + i, t.ttc, { type: 'number', step: '0.01', ia: true })}</div>`).join('')}${S.champ('Couverts', 'couverts', r.couverts, { type: 'number', ia: true })}
      <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Enregistrer les ventes</button></div></div></form>`);
    sh.querySelector('#fZ').onsubmit = e => { e.preventDefault(); const v = S.lireForm(sh); (r.tva || []).forEach((_, i) => { const tx = v['tx' + i], ttc = v['ttc' + i]; db().add('ventes', { jour: v.jour, libelle: 'Ticket Z (photo)', quantite: 1, montant_ttc: ttc, montant_ht: r2(ttc / (1 + tx / 100)), taux_tva: tx, source: 'ticket_z', exemple: !!r.exemple }); }); S.fermer(); S.toast('Ventes du ' + S.dd(v.jour) + ' enregistrées'); S.rendre(); };
  };

  S.module({ id: 'devis', etat: {}, sous: 'Devis depuis la carte, acompte ou arrhes, TVA 10 / 20 %', rendre: vueDevis });
  S.module({ id: 'compta', etat: {}, sous: 'Envoi mensuel au cabinet, TVA, trésorerie à 30 / 60 / 90 jours', rendre: vueCompta });
})();
