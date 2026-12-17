/* Caisse (modèle de la « Caisse du Bistrot ») : tickets à numéro continu, chaînés, inaltérables ; journal ; clôtures Z.
   EN TEST tant que l'établissement n'est pas certifié NF525 / LNE (obligatoire depuis le 1er septembre 2026) :
   ne pas utiliser pour encaisser de vraies ventes. Elle alimente les autres modules par des événements. */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db;
  const MODES = [['cb', 'Carte bancaire'], ['especes', 'Espèces'], ['titre_resto', 'Titre-restaurant'], ['cheque', 'Chèque']];
  let panier = { lignes: [], table: null, couverts: 2, client_id: '', salarie_id: '', commande_id: null, reservation_id: null };
  const certifiee = () => !!db().etab().caisse_certifiee;
  const total = () => panier.lignes.reduce((a, l) => a + l.quantite * l.prix, 0);

  function banniere() {
    return certifiee() ? '' : `<div class="alerts"><b>Caisse en test.</b> Depuis le 1er septembre 2026, une caisse doit être certifiée NF525 (AFNOR) ou LNE. Tant que ce n’est pas fait, chaque ticket est marqué « TEST » et cette caisse ne doit pas servir à encaisser de vraies ventes. Votre caisse actuelle reste la caisse officielle ; ses ventes peuvent remonter par le connecteur ou par photo du ticket Z.</div>`;
  }

  function vueEncaisser(el, st) {
    const arts = db().all('articles', a => a.vendu_en_caisse && a.actif !== false);
    const cats = [...new Set(arts.map(a => a.categorie))];
    if (!st.cat || !cats.includes(st.cat)) st.cat = cats[0];
    const ouvertes = db().all('caisse_commandes', { statut: 'ouverte' });
    const resas = db().all('reservations', r => r.debut.slice(0, 10) === S.today() && ['confirmee', 'arrivee'].includes(r.statut));
    const tables = db().all('tables_salle');
    const resa = panier.reservation_id && db().get('reservations', panier.reservation_id);
    const acompte = resa ? resa.acompte_centimes / 100 : 0;
    el.innerHTML = banniere() + `<div class="cols">
      <section>
        <h3 style="margin-top:0">Table</h3>
        <div class="tiles" id="tbl">${tables.map(t => { const o = ouvertes.find(c => c.table_nom === t.nom), r = resas.find(x => x.table_id === t.id); return `<button class="tile${panier.table === t.nom ? ' on' : ''}${o ? ' busy' : ''}" data-t="${S.esc(t.nom)}">${S.esc(t.nom)}<b>${o ? S.eur(o.lignes.reduce((a, l) => a + l.quantite * l.prix, 0)) : t.places + ' pl.'}</b><small>${o ? 'ouverte' : r ? S.esc(r.nom) + ' · ' + S.hm(r.debut) : 'libre'}</small></button>`; }).join('')}<button class="tile${panier.table === 'Comptoir' ? ' on' : ''}" data-t="Comptoir">Comptoir<b>Vente directe</b></button></div>
        <h3>Articles</h3>
        <div class="cats pre">${cats.map(c => `<button type="button" data-cat="${S.esc(c)}" aria-pressed="${c === st.cat}">${S.esc(c)}</button>`).join('')}</div>
        <div class="tiles" id="arts">${arts.filter(a => a.categorie === st.cat).map(a => `<button class="tile" data-a="${a.id}">${S.esc(a.nom)}<b>${S.eur2(a.prix_vente_ttc)}</b><small>TVA ${a.taux_tva} %</small></button>`).join('')}</div>
      </section>
      <aside class="ticket" aria-label="Ticket en cours">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><b style="font:700 24px 'Barlow Condensed',sans-serif">${panier.table ? S.esc(panier.table) : 'Choisir une table'}</b>${certifiee() ? '' : '<span class="tag warn">TEST</span>'}</div>
        ${resa ? `<p class="ex" style="margin:4px 0">${S.esc(resa.nom)} · ${resa.couverts} couverts${resa.allergies ? ` · <b class="over">allergies : ${S.esc(resa.allergies)}</b>` : ''}</p>` : ''}
        <div class="g2">${S.champ('Couverts', 'couverts', panier.couverts, { type: 'number' })}${S.champ('Serveur', 'salarie_id', panier.salarie_id, { select: [['', '—'], ...db().all('salaries', s => s.actif !== false).map(s => [s.id, s.nom])] })}</div>
        ${db().moduleActif('fideles') ? S.champ('Client fidèle', 'client_id', panier.client_id, { select: [['', 'Aucun'], ...db().all('clients').map(c => [c.id, c.nom])] }) : ''}
        <div id="lignes" style="margin-top:10px">${panier.lignes.length ? panier.lignes.map((l, i) => `<div class="l"><button class="qty" data-m="${i}" aria-label="Retirer un ${S.esc(l.libelle)}">−</button><span>${l.quantite} × ${S.esc(l.libelle)}</span><button class="qty" data-p="${i}" aria-label="Ajouter un ${S.esc(l.libelle)}">+</button><b>${S.eur2(l.quantite * l.prix)}</b></div>`).join('') : '<p class="ex">Touchez un article pour l’ajouter.</p>'}</div>
        <div class="tt"><span>Total TTC</span><span>${S.eur2(total())}</span></div>
        ${acompte ? `<p class="ex">Acompte de réservation déduit : ${S.eur2(acompte)} · reste ${S.eur2(Math.max(0, total() - acompte))}</p>` : ''}
        <div class="acts"><button class="btn" id="att"${panier.lignes.length && panier.table ? '' : ' disabled'}>Mettre en attente</button><div class="g"><button class="btn main" id="enc"${panier.lignes.length ? '' : ' disabled'}>Encaisser</button></div></div>
        <p class="ex">À l’encaissement, la caisse prévient : Stock (fiches techniques), Cave, Les Fidèles (points), Avis (demande aux clients d’accord), Réservations (table libérée), Compta (clôture Z et TVA).</p>
      </aside></div>`;
    S.$('#tbl').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; choisirTable(b.dataset.t); };
    el.querySelector('.cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (b) { st.cat = b.dataset.cat; S.rendre(); } };
    S.$('#arts').onclick = e => { const b = e.target.closest('[data-a]'); if (!b) return; const a = db().get('articles', b.dataset.a); const l = panier.lignes.find(x => x.article_id === a.id); if (l) l.quantite++; else panier.lignes.push({ article_id: a.id, libelle: a.nom, quantite: 1, prix: a.prix_vente_ttc, tva: a.taux_tva, remise: 0 }); S.rendre(); };
    S.$('#lignes').onclick = e => { const m = e.target.closest('[data-m]'), p = e.target.closest('[data-p]'); if (p) panier.lignes[+p.dataset.p].quantite++; if (m) { const l = panier.lignes[+m.dataset.m]; if (--l.quantite <= 0) panier.lignes.splice(+m.dataset.m, 1); } if (m || p) S.rendre(); };
    ['couverts', 'salarie_id', 'client_id'].forEach(k => { const i = el.querySelector(`[name=${k}]`); if (i) i.onchange = () => panier[k] = k === 'couverts' ? +i.value : i.value; });
    S.$('#att').onclick = () => { const o = { table_nom: panier.table, couverts: panier.couverts, lignes: panier.lignes, salarie_id: panier.salarie_id || null, client_id: panier.client_id || null, reservation_id: panier.reservation_id, statut: 'ouverte' }; if (panier.commande_id) db().upd('caisse_commandes', panier.commande_id, o); else db().add('caisse_commandes', o); S.toast('Table ' + panier.table + ' en attente'); reset(); S.rendre(); };
    S.$('#enc').onclick = () => payer(acompte);
  }
  function reset() { panier = { lignes: [], table: null, couverts: 2, client_id: '', salarie_id: '', commande_id: null, reservation_id: null }; }
  function choisirTable(nom) {
    const o = db().all('caisse_commandes', c => c.statut === 'ouverte' && c.table_nom === nom)[0];
    const t = db().all('tables_salle').find(x => x.nom === nom);
    const r = t && db().all('reservations', x => x.table_id === t.id && x.debut.slice(0, 10) === S.today() && ['confirmee', 'arrivee'].includes(x.statut))[0];
    if (o) panier = { lignes: o.lignes.map(l => Object.assign({}, l)), table: nom, couverts: o.couverts, client_id: o.client_id || '', salarie_id: o.salarie_id || '', commande_id: o.id, reservation_id: o.reservation_id || (r && r.id) || null };
    else { const keep = panier.table ? [] : panier.lignes; reset(); panier.lignes = keep; panier.table = nom; if (r) { panier.reservation_id = r.id; panier.couverts = r.couverts; if (r.statut === 'confirmee') db().upd('reservations', r.id, { statut: 'arrivee' }); } }
    S.rendre();
  }
  function payer(acompte) {
    const du = Math.max(0, Math.round((total() - acompte) * 100) / 100);
    let reg = [['cb', du]];
    const dessiner = () => {
      const paye = reg.reduce((a, [, m]) => a + (+m || 0), 0);
      const sh = S.ouvrir(`<h2 id="sheet-t">Encaisser ${S.eur2(du)}</h2>${certifiee() ? '' : '<p class="lead"><b class="over">Vente de test</b> : le ticket sera marqué TEST.</p>'}
        ${acompte ? `<p class="ex">Acompte déjà versé : ${S.eur2(acompte)}</p>` : ''}
        <div id="regs">${reg.map(([m, v], i) => `<div class="g2">${S.champ('Mode', 'm' + i, m, { select: MODES })}${S.champ('Montant', 'v' + i, v, { type: 'number', step: '0.01' })}</div>`).join('')}</div>
        <div class="pre"><button type="button" id="plus">+ Autre règlement</button><button type="button" id="egal">Partager à parts égales (${panier.couverts})</button></div>
        <p class="${Math.abs(paye - du) > .005 ? 'over' : 'ex'}">Réglé : ${S.eur2(paye)}${paye > du ? ' · à rendre ' + S.eur2(paye - du) : paye < du ? ' · manque ' + S.eur2(du - paye) : ''}</p>
        <div class="acts"><button class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main" id="ok"${paye + .005 < du ? ' disabled' : ''}>${S.icon('ok')}Valider le ticket</button></div></div>`);
      const lire = () => { reg = reg.map((_, i) => [sh.querySelector('[name=m' + i + ']').value, +sh.querySelector('[name=v' + i + ']').value || 0]); };
      S.$$('input,select', sh).forEach(i => i.onchange = () => { lire(); dessiner(); });
      sh.querySelector('#plus').onclick = () => { lire(); reg.push(['especes', Math.max(0, Math.round((du - reg.reduce((a, [, m]) => a + m, 0)) * 100) / 100)]); dessiner(); };
      sh.querySelector('#egal').onclick = () => { const n = Math.max(1, panier.couverts), p = Math.floor(du / n * 100) / 100; reg = [...Array(n)].map((_, i) => ['cb', i === n - 1 ? Math.round((du - p * (n - 1)) * 100) / 100 : p]); dessiner(); };
      sh.querySelector('#ok').onclick = async () => {
        lire();
        const paye = reg.reduce((a, [, m]) => a + m, 0), rendu = Math.max(0, paye - du);
        const reglements = reg.filter(([, m]) => m > 0).map(([mode, montant]) => ({ mode, montant }));
        if (rendu) { const e = reglements.find(r => r.mode === 'especes'); if (e) e.montant = Math.round((e.montant - rendu) * 100) / 100; }
        if (acompte) reglements.push({ mode: 'acompte', montant: acompte });
        try {
          const tk = await db().encaisser({ lignes: panier.lignes, reglements, table_nom: panier.table, couverts: panier.couverts, salarie_id: panier.salarie_id || null, client_id: panier.client_id || null, commande_id: panier.commande_id, reservation_id: panier.reservation_id });
          S.fermer(); S.toast('Ticket n° ' + tk.numero + ' · ' + S.eur2(tk.total_ttc) + (tk.mode === 'test' ? ' (TEST)' : '') + (rendu ? ' · rendre ' + S.eur2(rendu) : '')); reset(); S.rendre();
        } catch (e) { S.toast('Encaissement refusé : ' + (e.message || e)); }
      };
    };
    dessiner();
  }

  function vueTickets(el) {
    const T = db().all('caisse_tickets').sort((a, b) => b.numero - a.numero);
    el.innerHTML = `<div class="tools"><h2 class="sec" style="margin:0">Tickets</h2><button class="btn" id="verif">${S.icon('lock')}Vérifier l’intégrité</button></div>
      <div class="scroll"><table class="rec"><thead><tr><th>N°</th><th class="l">Jour</th><th class="l">Table</th><th>Couverts</th><th>TTC</th><th class="l">Règlement</th><th class="l"></th></tr></thead><tbody>
      ${T.map(t => `<tr data-id="${t.id}" style="cursor:pointer"><td>${t.numero}${t.type === 'avoir' ? ' <span class="tag warn">avoir</span>' : ''}</td><td class="l">${S.dd(t.jour)} ${S.hm(t.cree_le)}</td><td class="l">${S.esc(t.table_nom || '')}</td><td>${t.couverts || ''}</td><td>${S.eur2(t.total_ttc)}</td><td class="l">${S.esc((t.reglements || []).map(r => r.mode).join(' + '))}</td><td class="l">${t.importe ? '<span class="tag">caisse actuelle</span>' : t.mode === 'test' ? '<span class="tag warn">TEST</span>' : ''}</td></tr>`).join('')}
      </tbody></table></div><p class="ex">Les tickets « caisse actuelle » sont une copie de l’export fiscal du 15/12/2026 (Caisse du Bistrot, intégrité vérifiée par cet export). Un ticket ne se modifie jamais : on émet un avoir.</p>`;
    S.$$('tr[data-id]', el).forEach(r => r.onclick = () => detail(db().get('caisse_tickets', r.dataset.id)));
    S.$('#verif').onclick = async () => { const v = await db().verifierCaisse(); S.ouvrir(`<h2 id="sheet-t">${v.ok ? 'Intégrité vérifiée' : 'Anomalies détectées'}</h2><p>${v.tickets} ticket(s) émis dans la suite recalculés : numérotation continue, chaînage et empreintes SHA-256.</p>${v.erreurs.length ? `<ul>${v.erreurs.map(x => '<li>' + S.esc(x) + '</li>').join('')}</ul>` : ''}<div class="acts"><button class="btn main" data-fermer>Fermer</button></div>`); };
  }
  function detail(t) {
    const sh = S.ouvrir(`<h2 id="sheet-t">${t.type === 'avoir' ? 'Avoir' : 'Ticket'} n° ${t.numero}</h2><p class="lead">${S.dLong(t.jour)} · ${S.hm(t.cree_le)} · ${S.esc(t.table_nom || '')}${t.mode === 'test' && !t.importe ? ' · <b class="over">TEST</b>' : ''}</p>
      <table class="rec"><tbody>${t.lignes.map(l => `<tr><td>${l.quantite} × ${S.esc(l.libelle)}</td><td>TVA ${l.tva} %</td><td>${S.eur2(l.quantite * l.prix)}</td></tr>`).join('')}</tbody><tfoot><tr><td><b>Total TTC</b></td><td>dont TVA ${S.eur2(t.total_tva)}</td><td><b>${S.eur2(t.total_ttc)}</b></td></tr></tfoot></table>
      <p class="ex" style="word-break:break-all">Empreinte : ${S.esc(t.hash)}<br>Précédente : ${S.esc(t.hash_precedent || '—')}</p>
      <div class="acts"><button class="btn" data-fermer>Fermer</button><div class="g">${t.type === 'vente' && !t.importe ? '<button class="btn warn" id="avoir">Émettre un avoir</button>' : ''}</div></div>`);
    const b = sh.querySelector('#avoir');
    if (b) b.onclick = async () => { const motif = prompt('Motif de l’avoir (obligatoire)'); if (!motif) return; await db().encaisser({ type: 'avoir', lignes: t.lignes, reglements: t.reglements, table_nom: t.table_nom, couverts: t.couverts, ticket_origine: t.id, motif }); S.fermer(); S.toast('Avoir émis'); S.rendre(); };
  }

  function vueClotures(el) {
    const C = db().all('caisse_clotures').sort((a, b) => (b.debut || '').localeCompare(a.debut || ''));
    const jours = [...new Set(db().all('caisse_tickets', t => !t.importe).map(t => t.jour))].filter(j => !C.some(c => c.type === 'jour' && c.debut === j)).sort();
    el.innerHTML = `<h2 class="sec">Clôtures (tickets Z)</h2>
      ${jours.length ? `<div class="note">Journée${jours.length > 1 ? 's' : ''} à clôturer : ${jours.map(j => `<button class="btn" data-z="${j}">${S.dd(j)}</button>`).join(' ')}</div>` : ''}
      <ul class="list">${C.map(c => `<li><div><span class="t">Z n° ${c.numero} · ${S.dLong(c.debut)}</span><small>${c.totaux.nb_tickets} tickets · ${c.totaux.couverts || 0} couverts · TVA ${S.eur2(c.totaux.total_tva)}${c.importe ? ' · caisse actuelle' : c.mode === 'test' ? ' · TEST' : ''}</small></div><b style="font:700 22px 'Barlow Condensed',sans-serif">${S.eur2(c.totaux.total_ttc)}</b></li>`).join('') || S.vide('Aucune clôture.')}</ul>
      <p class="ex">Chaque clôture part vers la Compta (CA et TVA par taux). Restaurant qui garde sa caisse : connecteur Chift (à contractualiser) ou « Ajouter par photo › Ticket Z ».</p>`;
    S.$$('[data-z]', el).forEach(b => b.onclick = () => cloturer(b.dataset.z));
  }
  function cloturer(j) {
    const T = db().all('caisse_tickets', t => t.jour === j && !t.importe), tva = {};
    T.forEach(t => (t.detail_tva || []).forEach(d => { tva[d.taux] = tva[d.taux] || { taux: d.taux, ttc: 0, ht: 0, tva: 0 }; ['ttc', 'ht', 'tva'].forEach(k => tva[d.taux][k] = Math.round((tva[d.taux][k] + d[k]) * 100) / 100); }));
    const reg = {}; T.forEach(t => (t.reglements || []).forEach(r => reg[r.mode] = Math.round(((reg[r.mode] || 0) + r.montant) * 100) / 100));
    const totaux = { nb_tickets: T.length, total_ttc: T.reduce((a, t) => a + t.total_ttc, 0), total_ht: T.reduce((a, t) => a + t.total_ht, 0), total_tva: T.reduce((a, t) => a + t.total_tva, 0), couverts: T.reduce((a, t) => a + (t.couverts || 0), 0), tva: Object.values(tva), reglements: reg, premier_ticket: Math.min(...T.map(t => t.numero)), dernier_ticket: Math.max(...T.map(t => t.numero)) };
    const n = db().all('caisse_clotures').reduce((a, c) => Math.max(a, c.numero), 0) + 1;
    db().add('caisse_clotures', { numero: n, type: 'jour', debut: j, fin: j, totaux, mode: certifiee() ? 'certifie' : 'test' });
    db().journalCaisse('cloture', 'Clôture journalière du ' + S.dd(j));
    db().emettre('caisse.cloture', 'caisse', { texte: 'Clôture du ' + S.dd(j) + ' : ' + S.eur2(totaux.total_ttc), detail: 'CA et TVA envoyés à la Compta', jour: j, totaux });
    S.toast('Journée clôturée'); S.rendre();
  }
  function vueAppareils(el) {
    const A = db().all('caisse_appareils'), J = db().all('caisse_journal').sort((a, b) => b.numero - a.numero).slice(0, 30);
    el.innerHTML = `<h2 class="sec">Appareils autorisés comme caisse</h2><ul class="list">${A.map(a => `<li data-id="${a.id}"><div><span class="t">${S.esc(a.nom)}</span><small>${a.autorise ? 'autorisé le ' + S.dd(a.autorise_le) : 'non autorisé'}</small></div><div class="b"><button class="btn${a.autorise ? ' warn' : ''}" data-tg>${a.autorise ? 'Retirer' : 'Autoriser'}</button></div></li>`).join('')}</ul>
      <button class="btn" id="apN">${S.icon('plus')}Appairer cet appareil</button>
      <h2 class="sec">Journal des événements techniques</h2><ul class="list">${J.map(j => `<li><div><span class="t">${S.esc(j.libelle)}</span><small>n° ${j.numero} · ${S.dd(j.cree_le.slice(0, 10))} ${S.hm(j.cree_le)}</small></div></li>`).join('') || S.vide('Journal vide.')}</ul>`;
    S.$$('[data-tg]', el).forEach(b => b.onclick = () => { const a = db().get('caisse_appareils', b.closest('li').dataset.id); db().upd('caisse_appareils', a.id, { autorise: !a.autorise, autorise_le: new Date().toISOString() }); db().journalCaisse('appareil', (a.autorise ? 'Appareil retiré : ' : 'Appareil autorisé comme caisse : ') + a.nom); S.rendre(); });
    S.$('#apN').onclick = () => { const nom = prompt('Nom de cet appareil (ex. tablette comptoir)'); if (!nom) return; db().add('caisse_appareils', { nom, autorise: true, autorise_le: new Date().toISOString() }); db().journalCaisse('appareil', 'Appareil autorisé comme caisse : ' + nom); S.rendre(); };
  }

  S.module({
    id: 'caisse', etat: { vue: 'encaisser' },
    sous: () => certifiee() ? 'Caisse certifiée' : 'En test · certification NF525 / LNE à obtenir avant toute vente réelle',
    rendre(el, st) {
      el.innerHTML = `<div class="tools">${S.seg('vue', [['encaisser', 'Encaisser'], ['tickets', 'Tickets'], ['clotures', 'Clôtures Z'], ['appareils', 'Appareils et journal']], st.vue)}${certifiee() ? '' : `<span class="tag warn">${S.icon('alerte')}En test</span>`}</div><div id="cv"></div>`;
      ({ encaisser: vueEncaisser, tickets: vueTickets, clotures: vueClotures, appareils: vueAppareils })[st.vue](S.$('#cv'), st);
    },
  });
})();
