/* Achats : Factures (lecture par e-mail ou photo, hausses de prix, rapprochement commande),
   Stock (déstockage par fiches techniques, inventaire par zone, seuils), Commandes (bon proposé, validation, contrôle livraison). */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db, C = () => S.calc;
  const JSEM = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const four = id => db().get('fournisseurs', id) || { nom: '—', jours_livraison: [] };
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').trim();
  const trouverArticle = lib => db().all('articles', a => a.type === 'produit').find(a => norm(a.nom) === norm(lib) || norm(lib).includes(norm(a.nom)));
  const trouverFour = nom => db().all('fournisseurs').find(f => norm(f.nom).split(' ')[0] === norm(nom).split(' ')[0]);
  const tol = () => +db().reglage('ecart_prix', 3) / 100;
  const prochaineLivraison = f => { for (let i = 1; i <= 7; i++) { const j = S.addD(S.today(), i); if ((f.jours_livraison || []).includes(JSEM[S.pd(j).getDay()])) return j; } return S.addD(S.today(), f.delai_jours || 1); };

  // ================================================================ Factures
  function vueFactures(el, st) {
    const F = db().all('factures_achat').sort((a, b) => (b.date_facture || '').localeCompare(a.date_facture || ''));
    const mois = S.today().slice(0, 7), hausses = db().all('lignes_facture', l => l.prix_precedent_ht && l.prix_unitaire_ht > l.prix_precedent_ht * (1 + tol()));
    el.innerHTML = S.figs([['À valider', F.filter(f => f.statut === 'a_valider').length], ['Achats du mois (HT)', S.eur(F.filter(f => (f.date_facture || '').startsWith(mois) && f.statut !== 'litige').reduce((a, f) => a + f.total_ht, 0))], ['Hausses de prix', hausses.length, 'au-delà de ' + S.pct(tol()), hausses.length ? 'over' : ''], ['Litiges', F.filter(f => f.statut === 'litige').length]]) + `
      <div class="tools"><div class="note" style="margin:0;flex:1 1 320px">${S.icon('mail')} Transférez vos factures à <b>${S.esc(db().reglage('email_factures', ''))}</b> : elles sont lues automatiquement chaque nuit.</div>
      <button class="btn main" id="fPh">${S.icon('photo')}Photo de la facture</button></div>
      <ul class="list">${F.map(f => `<li data-id="${f.id}"><div><span class="t">${S.esc(four(f.fournisseur_id).nom)} · ${S.esc(f.numero || '')}</span><small>${f.date_facture ? S.dd(f.date_facture) : ''} · ${f.source === 'email' ? 'reçue par e-mail' : f.source === 'photo' ? 'photographiée' : f.source}${f.lue_par_ia ? ' · lue par l’assistant' : ''}${f.exemple ? ' · exemple' : ''}</small></div>
        <div class="b"><b style="font:700 20px 'Barlow Condensed',sans-serif;align-self:center">${S.eur2(f.total_ht)} HT</b>${statutTag(f.statut)}<button class="btn" data-o>Ouvrir</button></div></li>`).join('') || S.vide('Aucune facture.')}</ul>
      <h2 class="sec">Hausses de prix détectées</h2>
      <ul class="list">${hausses.map(l => `<li><div><span class="t">${S.esc(l.libelle)}</span><small>${S.eur2(l.prix_precedent_ht)} → ${S.eur2(l.prix_unitaire_ht)} HT · ${S.esc(four((db().get('factures_achat', l.facture_id) || {}).fournisseur_id).nom)}</small></div><span class="tag warn">+${S.pct((l.prix_unitaire_ht - l.prix_precedent_ht) / l.prix_precedent_ht)}</span></li>`).join('') || S.vide('Aucune hausse au-delà de la tolérance.')}</ul>`;
    S.$('#fPh').onclick = () => S.ia.prendre('facture');
    S.$$('[data-o]', el).forEach(b => b.onclick = () => ouvrirFacture(db().get('factures_achat', b.closest('li').dataset.id)));
  }
  const statutTag = s => ({ a_valider: '<span class="tag ia">à valider</span>', validee: '<span class="tag ok">validée</span>', litige: '<span class="tag warn">écart signalé</span>', payee: '<span class="tag">payée</span>' }[s] || '');

  function ouvrirFacture(f, ia = false, r = null) {
    const L = db().all('lignes_facture', { facture_id: f.id }), fo = four(f.fournisseur_id);
    const cmd = db().all('commandes_fournisseur', c => c.fournisseur_id === f.fournisseur_id && ['envoyee', 'recue'].includes(c.statut)).sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || ''))[0];
    const lc = cmd ? db().all('lignes_commande', { commande_id: cmd.id }) : [];
    const att = f.statut === 'a_valider' && (ia || f.lue_par_ia);
    const sh = S.ouvrir(`<h2 id="sheet-t">Facture ${S.esc(fo.nom)}</h2>${S.ia.avertissementExemple(r)}
      ${att ? `<p class="lead"><span class="v-ia">${S.icon('ia')} Champs en bleu remplis par l’assistant.</span> Corrigez si besoin, puis validez.</p>` : ''}
      <form id="fF"><div class="g2">${S.champ('Fournisseur', 'fournisseur_id', f.fournisseur_id, { select: db().all('fournisseurs').map(x => [x.id, x.nom]), ia: att })}${S.champ('N° de facture', 'numero', f.numero, { ia: att })}</div>
      <div class="g3">${S.champ('Date', 'date_facture', f.date_facture, { type: 'date', ia: att })}${S.champ('Échéance', 'echeance', f.echeance || S.addD(f.date_facture || S.today(), 30), { type: 'date' })}${S.champ('Total HT', 'total_ht', f.total_ht, { type: 'number', step: '0.01', ia: att })}</div></form>
      <div class="scroll" style="margin-top:12px"><table class="rec"><thead><tr><th>Ligne</th><th>Qté</th><th>Prix HT</th><th>Avant</th><th>Écart</th>${cmd ? '<th>Commandé</th>' : ''}</tr></thead><tbody>
      ${L.map(l => { const e = l.prix_precedent_ht ? (l.prix_unitaire_ht - l.prix_precedent_ht) / l.prix_precedent_ht : 0, c = lc.find(x => x.article_id === l.article_id); return `<tr><td class="${att ? 'v-ia' : ''}">${S.esc(l.libelle)}${l.article_id ? '' : ' <span class="tag warn">hors catalogue</span>'}</td><td>${S.num(l.quantite)} ${S.esc(l.unite || '')}</td><td class="${att ? 'v-ia' : ''}">${S.eur2(l.prix_unitaire_ht)}</td><td>${l.prix_precedent_ht ? S.eur2(l.prix_precedent_ht) : '—'}</td><td class="${e > tol() ? 'over' : ''}">${l.prix_precedent_ht ? (e > 0 ? '+' : '') + S.pct(e) : '—'}</td>${cmd ? `<td class="${c && c.quantite !== l.quantite ? 'over' : ''}">${c ? S.num(c.quantite) : '—'}</td>` : ''}</tr>`; }).join('')}
      </tbody></table></div>
      ${cmd ? `<p class="ex">Rapprochée de la commande du ${S.dd(cmd.cree_le.slice(0, 10))} (${cmd.statut === 'recue' ? 'livraison contrôlée' : 'pas encore réceptionnée'}).</p>` : '<p class="ex">Aucune commande correspondante à rapprocher.</p>'}
      <div class="acts"><button class="btn" data-fermer>Fermer</button><div class="g">${f.statut === 'a_valider' || f.statut === 'litige' ? `<button class="btn warn" id="lit">Signaler l’écart au fournisseur</button><button class="btn main" id="val">${S.icon('ok')}Valider la facture</button>` : ''}</div></div>`, { wide: true });
    const save = () => { const v = S.lireForm(sh.querySelector('#fF')); db().upd('factures_achat', f.id, v); return Object.assign(f, v); };
    const v = sh.querySelector('#val'); if (v) v.onclick = () => { validerFacture(save()); S.fermer(); S.toast('Facture validée : prix et stock mis à jour'); S.rendre(); };
    const li = sh.querySelector('#lit'); if (li) li.onclick = () => { save(); db().upd('factures_achat', f.id, { statut: 'litige' }); S.fermer(); S.toast('Écart signalé : e-mail préparé pour ' + four(f.fournisseur_id).nom + ' (envoi simulé)'); S.rendre(); };
  }
  function validerFacture(f) {
    db().upd('factures_achat', f.id, { statut: 'validee' });
    const recue = db().all('commandes_fournisseur', c => c.fournisseur_id === f.fournisseur_id && c.statut === 'recue').length > 0;
    db().emettre('facture.validee', 'factures', { facture_id: f.id, fournisseur_id: f.fournisseur_id, numero: f.numero, total_ht: f.total_ht, deja_recu: recue, texte: 'Facture ' + four(f.fournisseur_id).nom + ' validée', detail: S.eur2(f.total_ht) + ' HT' });
    db().all('a_valider', x => x.module === 'factures' && x.statut === 'en_attente' && x.charge && x.charge.facture_id === f.id).forEach(x => db().upd('a_valider', x.id, { statut: 'valide', valide_le: new Date().toISOString() }));
  }
  S.validateurs.factures = x => { const f = x.charge && db().get('factures_achat', x.charge.facture_id); if (f) validerFacture(f); return true; };
  S.ia.formulaires.facture = r => {
    let fo = trouverFour(r.fournisseur); if (!fo) fo = db().add('fournisseurs', { nom: r.fournisseur });
    const f = db().add('factures_achat', { fournisseur_id: fo.id, numero: r.numero, date_facture: r.date, echeance: S.addD(r.date || S.today(), 30), total_ht: r.total_ht, total_ttc: Math.round(r.total_ht * 1.055 * 100) / 100, statut: 'a_valider', source: 'photo', lue_par_ia: true, exemple: !!r.exemple });
    (r.lignes || []).forEach(l => { const a = trouverArticle(l.libelle); db().add('lignes_facture', { facture_id: f.id, article_id: a ? a.id : null, libelle: l.libelle, quantite: l.quantite, unite: l.unite, prix_unitaire_ht: l.prix_unitaire_ht, prix_precedent_ht: a ? a.prix_achat_ht : null }); });
    S.aller('factures'); ouvrirFacture(f, true, r);
  };

  // ================================================================ Stock
  function vueStock(el, st) {
    const v = st.sv || 'etat';
    el.innerHTML = `<div class="tools">${S.seg('sv', [['etat', 'État du stock'], ['inventaire', 'Inventaire'], ['fiches', 'Fiches techniques'], ['mvt', 'Mouvements']], v)}</div><div id="sv"></div>`;
    ({ etat: stockEtat, inventaire: stockInventaire, fiches: stockFiches, mvt: stockMvt })[v](S.$('#sv'), st);
  }
  const produits = () => db().all('articles', a => a.type === 'produit' && a.actif !== false);
  const seuilDe = id => db().all('seuils', { article_id: id })[0];
  const zones = () => db().all('emplacements_stock').sort((a, b) => a.ordre - b.ordre).map(z => z.nom);
  function stockEtat(el) {
    const P = produits(), val = P.reduce((a, p) => a + Math.max(0, C().stock(p.id)) * (p.prix_achat_ht || 0), 0), bas = P.filter(p => { const s = seuilDe(p.id); return s && C().stock(p.id) < s.seuil; });
    const inv = db().all('inventaires').sort((a, b) => (b.jour || '').localeCompare(a.jour || ''))[0];
    el.innerHTML = S.figs([['Valeur du stock (HT)', S.eur(val)], ['Sous le seuil', bas.length, '', bas.length ? 'over' : ''], ['Dernier inventaire', inv ? S.dd(inv.jour) : '1er déc.'], ['Écart théorique / réel', inv && inv.ecart != null ? S.eur(inv.ecart) : '—', 'au dernier inventaire']]) +
      zones().map(z => { const L = P.filter(p => p.zone_stock === z); return L.length ? `<h3>${S.esc(z)}</h3><div class="scroll"><table class="rec"><thead><tr><th>Produit</th><th>Stock théorique</th><th>Seuil</th><th>Valeur</th><th class="l"></th></tr></thead><tbody>${L.map(p => { const q = C().stock(p.id), s = seuilDe(p.id); return `<tr><td>${S.esc(p.nom)}</td><td class="${s && q < s.seuil ? 'over' : ''}">${S.num(q)} ${S.esc(p.unite)}</td><td>${s ? S.num(s.seuil) : '—'}</td><td>${S.eur(Math.max(0, q) * (p.prix_achat_ht || 0))}</td><td class="l">${s && q < s.seuil ? '<span class="tag warn">à commander</span>' : ''}</td></tr>`; }).join('')}</tbody></table></div>` : ''; }).join('') +
      `<p class="ex">Stock théorique = dernier inventaire + entrées (factures, livraisons) − ventes de la caisse déduites par les fiches techniques − pertes.</p>`;
  }
  function stockInventaire(el, st) {
    const Z = zones(); if (!st.zone || !Z.includes(st.zone)) st.zone = Z[0];
    const L = produits().filter(p => p.zone_stock === st.zone);
    el.innerHTML = `<p class="note">Comptez dans l’ordre des étagères, zone par zone, au téléphone. Seules les quantités saisies sont prises en compte.</p>
      <div class="pre" id="zn">${Z.map(z => `<button type="button" data-z="${S.esc(z)}" aria-pressed="${z === st.zone}">${S.esc(z)}</button>`).join('')}</div>
      <form id="fI"><ul class="list" style="margin-top:12px">${L.map(p => `<li style="grid-template-columns:minmax(0,1fr) 130px"><div><span class="t">${S.esc(p.nom)}</span><small>théorique : ${S.num(C().stock(p.id))} ${S.esc(p.unite)}</small></div><input type="number" step="0.1" inputmode="decimal" name="${p.id}" aria-label="Quantité comptée de ${S.esc(p.nom)}" placeholder="${S.esc(p.unite)}"></li>`).join('') || S.vide('Aucun produit dans cette zone.')}</ul>
      <div class="acts"><span></span><div class="g"><button class="btn main">${S.icon('ok')}Valider la zone ${S.esc(st.zone)}</button></div></div></form>`;
    S.$('#zn').onclick = e => { const b = e.target.closest('[data-z]'); if (b) { st.zone = b.dataset.z; S.rendre(); } };
    S.$('#fI').onsubmit = e => {
      e.preventDefault(); const v = S.lireForm(e.target), inv = db().add('inventaires', { jour: S.today(), zone: st.zone, statut: 'valide' }); let n = 0, ecart = 0;
      Object.entries(v).forEach(([id, q]) => { if (q == null) return; const th = C().stock(id), a = db().get('articles', id); db().add('lignes_inventaire', { inventaire_id: inv.id, article_id: id, quantite_comptee: q, quantite_theorique: th }); if (q !== th) db().add('mouvements_stock', { article_id: id, quantite: q - th, type: 'inventaire', origine: 'Inventaire ' + st.zone }); ecart += (q - th) * (a.prix_achat_ht || 0); n++; });
      db().upd('inventaires', inv.id, { ecart }); S.toast(n + ' produit(s) comptés · écart ' + S.eur(ecart)); S.rendre();
    };
  }
  function stockFiches(el) {
    const plats = db().all('articles', a => a.type === 'plat' && a.vendu_en_caisse);
    el.innerHTML = `<div class="scroll"><table class="rec"><thead><tr><th>Plat</th><th>Coût matière</th><th>Prix TTC</th><th>Marge HT</th><th>Food cost</th><th class="l"></th></tr></thead><tbody>
      ${plats.map(p => { const c = C().coutPlat(p.id), ht = p.prix_vente_ttc / (1 + p.taux_tva / 100); return `<tr data-id="${p.id}"><td>${S.esc(p.nom)}</td><td>${c != null ? S.eur2(c) : '—'}</td><td>${S.eur2(p.prix_vente_ttc)}</td><td>${c != null ? S.eur2(ht - c) : '—'}</td><td class="${c != null && c / ht > db().reglage('alerte_food_cost', 32) / 100 ? 'over' : ''}">${c != null ? S.pct(c / ht) : '—'}</td><td class="l"><button class="btn" data-f>${c != null ? 'Modifier' : 'Créer la fiche'}</button></td></tr>`; }).join('')}</tbody></table></div>
      <p class="ex">Chaque vente en caisse déduit du stock les ingrédients de la fiche. Les allergènes se renseignent dans La Carte.</p>`;
    S.$$('[data-f]', el).forEach(b => b.onclick = () => editerFiche(db().get('articles', b.closest('tr').dataset.id)));
  }
  function editerFiche(plat) {
    let f = db().all('fiches_techniques', { article_id: plat.id })[0];
    const ing = f ? db().all('ingredients_fiche', { fiche_id: f.id }).map(i => ({ article_id: i.article_id, quantite: i.quantite, id: i.id })) : [];
    const dessiner = () => {
      const sh = S.ouvrir(`<h2 id="sheet-t">Fiche technique · ${S.esc(plat.nom)}</h2><p class="lead">Quantités pour une portion.</p>
        <div id="ings">${ing.map((i, k) => `<div class="g2">${S.champ('Ingrédient', 'a' + k, i.article_id, { select: produits().map(p => [p.id, p.nom + ' (' + p.unite + ')']) })}${S.champ('Quantité', 'q' + k, i.quantite, { type: 'number', step: '0.001' })}</div>`).join('')}</div>
        <div class="pre"><button type="button" id="addI">+ Ingrédient</button></div>
        <div class="acts"><button class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main" id="okF">Enregistrer</button></div></div>`);
      const lire = () => ing.forEach((i, k) => { i.article_id = sh.querySelector('[name=a' + k + ']').value; i.quantite = +sh.querySelector('[name=q' + k + ']').value || 0; });
      sh.querySelector('#addI').onclick = () => { lire(); ing.push({ article_id: produits()[0].id, quantite: 0 }); dessiner(); };
      sh.querySelector('#okF').onclick = () => { lire(); if (!f) f = db().add('fiches_techniques', { article_id: plat.id, portions: 1 }); db().all('ingredients_fiche', { fiche_id: f.id }).forEach(i => db().del('ingredients_fiche', i.id)); ing.filter(i => i.quantite > 0).forEach(i => db().add('ingredients_fiche', { fiche_id: f.id, article_id: i.article_id, quantite: i.quantite, unite: db().get('articles', i.article_id).unite })); S.fermer(); S.toast('Fiche enregistrée'); S.rendre(); };
    };
    dessiner();
  }
  function stockMvt(el) {
    const M = db().all('mouvements_stock').sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || '')).slice(0, 60);
    el.innerHTML = `<ul class="list">${M.map(m => { const a = db().get('articles', m.article_id) || {}; return `<li><div><span class="t">${S.esc(a.nom)}</span><small>${S.esc(m.origine || m.type)} · ${S.dd(m.cree_le.slice(0, 10))} ${S.hm(m.cree_le)}</small></div><b class="${m.quantite < 0 ? 'over' : ''}" style="font:700 20px 'Barlow Condensed',sans-serif">${m.quantite > 0 ? '+' : ''}${S.num(m.quantite, 2)} ${S.esc(a.unite || '')}</b></li>`; }).join('')}</ul>`;
  }

  // ================================================================ Commandes
  function propositionCommandes() {
    const parF = {};
    produits().forEach(p => { const s = seuilDe(p.id), q = C().stock(p.id); if (s && q < s.seuil && p.fournisseur_id) (parF[p.fournisseur_id] = parF[p.fournisseur_id] || []).push({ article_id: p.id, quantite: Math.ceil(Math.max(0, s.quantite_cible - q)), stock: q, prix_ht: p.prix_achat_ht }); });
    return parF;
  }
  function vueCommandes(el, st) {
    const prop = propositionCommandes(), enCours = db().all('commandes_fournisseur', c => ['validee', 'envoyee'].includes(c.statut)), faites = db().all('commandes_fournisseur', c => c.statut === 'recue').slice(-5).reverse();
    st.qte = st.qte || {};
    el.innerHTML = `${Object.entries(prop).map(([fid, L]) => { const f = four(fid), liv = prochaineLivraison(f); return S.iaBloc(`Commande ${f.nom} préparée pour ${S.dLong(liv)}`, `<p>D’après le stock, les ventes et les seuils. Quantités modifiables avant l’envoi.</p>
        <table class="rec"><thead><tr><th>Produit</th><th>En stock</th><th>À commander</th><th>Prix HT</th></tr></thead><tbody>${L.map(l => { const a = db().get('articles', l.article_id), k = fid + '|' + l.article_id; return `<tr><td>${S.esc(a.nom)}</td><td>${S.num(l.stock)} ${S.esc(a.unite)}</td><td><input type="number" min="0" step="1" data-q="${k}" value="${st.qte[k] ?? l.quantite}" aria-label="Quantité de ${S.esc(a.nom)}" style="max-width:110px;min-height:40px" data-ia></td><td>${S.eur2(l.prix_ht)}</td></tr>`; }).join('')}</tbody></table>`,
        `<span class="ex" style="margin:0;align-self:center">${S.esc(f.email_commande || 'pas d’e-mail de commande')}</span><button class="btn main" data-env="${fid}">${S.icon('send')}Valider et envoyer</button>`); }).join('') || '<p class="note">Aucun produit sous le seuil : rien à commander.</p>'}
      <h2 class="sec">En attente de livraison</h2>
      <ul class="list">${enCours.map(c => `<li data-id="${c.id}"><div><span class="t">${S.esc(four(c.fournisseur_id).nom)}</span><small>envoyée le ${S.dd(c.cree_le.slice(0, 10))} · livraison prévue ${c.livraison_prevue ? S.dd(c.livraison_prevue) : '—'} · ${S.eur2(c.total_ht || 0)} HT</small></div><div class="b"><button class="btn" data-bl>${S.icon('photo')}Bon de livraison</button><button class="btn main" data-rec>Contrôler la livraison</button></div></li>`).join('') || S.vide('Aucune commande en attente.')}</ul>
      <h2 class="sec">Livraisons contrôlées</h2>
      <ul class="list">${faites.map(c => `<li><div><span class="t">${S.esc(four(c.fournisseur_id).nom)}</span><small>${S.dd(c.modifie_le.slice(0, 10))}</small></div>${c.ecarts ? `<span class="tag warn">${c.ecarts} écart(s)</span>` : '<span class="tag">conforme</span>'}</li>`).join('') || S.vide('—')}</ul>`;
    S.$$('[data-q]', el).forEach(i => i.oninput = () => st.qte[i.dataset.q] = +i.value);
    S.$$('[data-env]', el).forEach(b => b.onclick = () => envoyer(b.dataset.env, prop[b.dataset.env], st));
    S.$$('[data-rec]', el).forEach(b => b.onclick = () => reception(db().get('commandes_fournisseur', b.closest('li').dataset.id)));
    S.$$('[data-bl]', el).forEach(b => b.onclick = () => S.ia.prendre('bon_livraison'));
  }
  function envoyer(fid, L, st) {
    const f = four(fid), lignes = L.map(l => Object.assign({}, l, { quantite: st.qte[fid + '|' + l.article_id] ?? l.quantite })).filter(l => l.quantite > 0);
    const c = db().add('commandes_fournisseur', { fournisseur_id: fid, livraison_prevue: prochaineLivraison(f), statut: 'envoyee', propose_par_ia: true, envoyee_le: new Date().toISOString(), total_ht: lignes.reduce((a, l) => a + l.quantite * (l.prix_ht || 0), 0) });
    lignes.forEach(l => db().add('lignes_commande', { commande_id: c.id, article_id: l.article_id, quantite: l.quantite, prix_ht: l.prix_ht }));
    db().all('a_valider', x => x.module === 'commandes' && x.statut === 'en_attente').forEach(x => db().upd('a_valider', x.id, { statut: 'valide', valide_le: new Date().toISOString() }));
    S.toast('Bon de commande envoyé à ' + f.nom + ' (envoi simulé : e-mail non branché)'); S.rendre();
  }
  function reception(c, recusIA) {
    const L = db().all('lignes_commande', { commande_id: c.id });
    const sh = S.ouvrir(`<h2 id="sheet-t">Livraison ${S.esc(four(c.fournisseur_id).nom)}</h2><p class="lead">${recusIA ? '<span class="v-ia">Quantités lues sur le bon de livraison (en bleu).</span>' : 'Saisissez ce qui a été reçu.'}</p>
      <form id="fR"><table class="rec"><thead><tr><th>Produit</th><th>Commandé</th><th>Reçu</th></tr></thead><tbody>${L.map(l => { const a = db().get('articles', l.article_id), r = recusIA && recusIA[l.article_id]; return `<tr><td>${S.esc(a.nom)}</td><td>${S.num(l.quantite)} ${S.esc(a.unite)}</td><td><input type="number" step="0.1" name="${l.id}" value="${r ?? l.quantite}" style="max-width:110px;min-height:40px"${r != null ? ' data-ia' : ''}></td></tr>`; }).join('')}</tbody></table>
      ${S.champ('Motif des écarts', 'motif', '')}
      <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Valider la réception</button></div></div></form>`);
    sh.querySelector('#fR').onsubmit = e => {
      e.preventDefault(); const v = S.lireForm(e.target), rec = db().add('receptions', { commande_id: c.id, conforme: true }); let ec = 0;
      const lignes = L.map(l => { const recu = v[l.id] ?? l.quantite; if (recu !== l.quantite) { ec++; db().add('ecarts_reception', { reception_id: rec.id, article_id: l.article_id, attendu: l.quantite, recu, motif: v.motif }); } return { article_id: l.article_id, recu }; });
      db().upd('receptions', rec.id, { conforme: !ec }); db().upd('commandes_fournisseur', c.id, { statut: 'recue', ecarts: ec });
      db().emettre('commande.recue', 'commandes', { commande_id: c.id, lignes, texte: 'Livraison ' + four(c.fournisseur_id).nom + ' contrôlée', detail: ec ? ec + ' écart(s)' : 'conforme' });
      S.fermer(); S.toast(ec ? ec + ' écart(s) enregistré(s), stock mis à jour' : 'Livraison conforme, stock mis à jour'); S.rendre();
    };
  }
  S.ia.formulaires.bon_livraison = r => {
    S.fermer();
    const f = trouverFour(r.fournisseur), c = f && db().all('commandes_fournisseur', x => x.fournisseur_id === f.id && x.statut === 'envoyee').pop();
    S.aller('commandes');
    if (!c) { S.toast('Aucune commande en attente chez ' + r.fournisseur); return; }
    const recus = {}; (r.lignes || []).forEach(l => { const a = trouverArticle(l.libelle); if (a) recus[a.id] = l.quantite; });
    reception(c, recus);
  };
  S.validateurs.commandes = () => { S.aller('commandes'); return false; };

  S.module({ id: 'factures', etat: {}, sous: 'Lecture par e-mail ou photo, hausses de prix, rapprochement des commandes', rendre: vueFactures });
  S.module({ id: 'stock', etat: { sv: 'etat' }, sous: 'Stock théorique, inventaire par zone, seuils et fiches techniques', rendre: vueStock });
  S.module({ id: 'commandes', etat: {}, sous: 'Bons proposés selon le stock et les ventes, validation, contrôle des livraisons', rendre: vueCommandes });
})();
