/* Suite · données.
   Deux pilotes, même interface synchrone en lecture :
   - « local » : copie du Bistrot (data/bistrot-copie.json) + données d'exemple, enregistrées dans ce navigateur ;
   - « supabase » : projet Supabase DE TEST (config.js) ; les tables de l'établissement sont chargées en mémoire,
     les écritures partent vers Supabase (RLS appliquée côté serveur). La caisse passe par app.encaisser.
   Les échanges entre modules passent par Suite.db.emettre(type, source, charge) → table evenements + abonnés. */
(function () {
  'use strict';
  const S = window.Suite;
  const CLE = 'suite-v1';
  const TABLES = ['salaries', 'fournisseurs', 'articles', 'clients', 'ventes', 'documents', 'evenements', 'journal_audit', 'notifications', 'a_valider',
    'membres', 'permissions', 'modules_actifs', 'semaines', 'creneaux', 'demandes', 'pointages', 'factures_achat', 'lignes_facture', 'historique_prix',
    'emplacements_stock', 'fiches_techniques', 'ingredients_fiche', 'mouvements_stock', 'inventaires', 'lignes_inventaire', 'seuils',
    'commandes_fournisseur', 'lignes_commande', 'receptions', 'ecarts_reception', 'vins', 'mouvements_cave', 'equipements_froid', 'releves_temperature',
    'taches_nettoyage', 'nettoyages_faits', 'lots', 'etiquettes_dlc', 'non_conformites', 'tables_salle', 'reservations', 'cartes', 'rubriques',
    'elements_carte', 'devis', 'lignes_devis', 'cartes_fidelite', 'mouvements_points', 'cartes_cadeaux', 'campagnes', 'publications', 'avis',
    'reponses_avis', 'demandes_avis', 'exports_compta', 'caisse_appareils', 'caisse_commandes', 'caisse_tickets', 'caisse_journal', 'caisse_clotures'];
  const MODULES = ['caisse', 'planning', 'factures', 'stock', 'commandes', 'cave', 'hygiene', 'reservations', 'carte', 'devis', 'fideles', 'macom', 'avis', 'compta'];
  const MOD_PERM = ['accueil', 'caisse', 'planning', 'equipe', 'factures', 'stock', 'commandes', 'cave', 'hygiene', 'reservations', 'carte', 'devis', 'fideles', 'macom', 'avis', 'compta', 'reglages'];
  const ROLES = ['gerant', 'directeur', 'manager', 'salarie'];
  const AUDITEES = new Set(['salaries', 'membres', 'permissions', 'modules_actifs', 'factures_achat', 'creneaux', 'demandes', 'clients', 'devis', 'releves_temperature', 'lots', 'non_conformites']);

  let D = { etabs: {}, actif: null };   // etabs[id] = { etab, org, t: {table: rows[]} }
  let tSave;
  const abonnes = {};

  const sha256 = async txt => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

  const db = {
    pilote: (window.SUITE_CONFIG || {}).supabaseUrl ? 'supabase' : 'local',
    MODULES, MOD_PERM, ROLES,
    get etabId() { return D.actif; },
    E() { return D.etabs[D.actif]; },
    etab() { return this.E().etab; },
    org() { return this.E().org; },
    etabs() { return Object.values(D.etabs).filter(x => !x.etab.supprime_le).map(x => x.etab); },
    choisirEtab(id) { if (D.etabs[id]) { D.actif = id; this.sauver(); } },
    t(table) { const t = this.E().t; return t[table] || (t[table] = []); },
    all(table, f) {
      let r = this.t(table).filter(x => !x.supprime_le);
      if (typeof f === 'function') r = r.filter(f);
      else if (f) r = r.filter(x => Object.entries(f).every(([k, v]) => x[k] === v));
      return r;
    },
    get(table, id) { return this.t(table).find(x => x.id === id); },
    add(table, row) {
      const r = Object.assign({ id: S.uid(), organisation_id: this.org().id, etablissement_id: D.actif, cree_le: new Date().toISOString(), modifie_le: new Date().toISOString(), supprime_le: null }, row);
      this.t(table).push(r);
      this.audit(table, r, 'insert');
      this.distant('insert', table, r);
      this.sauver();
      return r;
    },
    upd(table, id, patch) {
      const r = this.get(table, id); if (!r) return null;
      const avant = Object.assign({}, r);
      Object.assign(r, patch, { modifie_le: new Date().toISOString() });
      this.audit(table, r, 'update', avant);
      this.distant('update', table, r, patch);
      this.sauver();
      return r;
    },
    del(table, id) { return this.upd(table, id, { supprime_le: new Date().toISOString() }); },   // suppression logique
    audit(table, r, action, avant) {
      if (!AUDITEES.has(table)) return;
      this.t('journal_audit').push({ id: S.uid(), etablissement_id: D.actif, table_nom: table, ligne_id: r.id, action, utilisateur: 'gérant (local)', cree_le: new Date().toISOString(), avant: avant ? JSON.stringify(avant).slice(0, 400) : null });
    },
    reglage(cle, def) { const r = this.etab().reglages || {}; return cle in r ? r[cle] : def; },
    setReglage(cle, val) { const e = this.etab(); e.reglages = Object.assign({}, e.reglages, { [cle]: val }); this.distant('update', 'etablissements', e, { reglages: e.reglages }); this.sauver(); },
    moduleActif(m) { const r = this.all('modules_actifs').find(x => x.module === m); return r ? r.actif : true; },
    setModule(m, on) { const r = this.all('modules_actifs').find(x => x.module === m); if (r) this.upd('modules_actifs', r.id, { actif: on }); else this.add('modules_actifs', { module: m, actif: on }); },
    aDesExemples() { return this.all('salaries').some(s => s.exemple) || this.all('articles').some(a => a.exemple); },

    // ------------------------------------------------ événements entre modules
    abonner(type, fn) { (abonnes[type] = abonnes[type] || []).push(fn); },
    emettre(type, source, charge) {
      const ev = this.add('evenements', { type, source, charge, traite_par: [] });
      (abonnes[type] || []).forEach(fn => { try { const m = fn(charge, ev); if (m) ev.traite_par.push(m); } catch (e) { console.warn(type, e); } });
      this.sauver();
      return ev;
    },
    aValider(module, titre, detail, charge = {}, par = 'ia') { return this.add('a_valider', { module, titre, detail, charge, propose_par: par, statut: 'en_attente' }); },
    notifier(module, titre, detail, niveau = 'info') { return this.add('notifications', { module, titre, detail, niveau }); },

    // ------------------------------------------------ caisse (mode test tant que non certifiée)
    async encaisser({ lignes, reglements, table_nom, couverts, salarie_id, client_id, commande_id, reservation_id, type = 'vente', ticket_origine = null, motif = null }) {
      const e = this.etab(), signe = type === 'avoir' ? -1 : 1;
      const tvaMap = {};
      let ttc = 0;
      lignes.forEach(l => { const m = signe * Math.round((l.quantite * l.prix - (l.remise || 0)) * 100) / 100; ttc += m; tvaMap[l.tva] = (tvaMap[l.tva] || 0) + m; });
      const detail = Object.entries(tvaMap).map(([taux, s]) => { const ht = Math.round(s / (1 + taux / 100) * 100) / 100; return { taux: +taux, ttc: Math.round(s * 100) / 100, ht, tva: Math.round((s - ht) * 100) / 100 }; });
      const ht = detail.reduce((a, x) => a + x.ht, 0);
      const bascule = this.reglage('heure_bascule', 5), now = new Date(), j = new Date(now.getTime() - bascule * 3600e3);
      const base = { type, mode: e.caisse_certifiee ? 'certifie' : 'test', jour: S.ds(j), lignes, total_ttc: Math.round(ttc * 100) / 100, total_ht: Math.round(ht * 100) / 100, total_tva: Math.round((ttc - ht) * 100) / 100, detail_tva: detail, reglements, couverts, table_nom, salarie_id, client_id, commande_id, ticket_origine, motif };
      let tk;
      if (this.pilote === 'supabase') {
        const { data, error } = await this.sb.rpc('encaisser', { etab: D.actif, p_lignes: lignes, p_reglements: reglements, p_table: table_nom, p_couverts: couverts, p_salarie: salarie_id, p_client: client_id, p_type: type, p_origine: ticket_origine, p_motif: motif });
        if (error) throw error;
        tk = this.add('caisse_tickets', Object.assign({ id: data }, base)); // reflet local ; la vérité est en base
      } else {
        const prec = this.t('caisse_tickets').reduce((a, x) => (!a || x.numero > a.numero ? x : a), null);
        const numero = (prec ? prec.numero : 0) + 1, hash_precedent = prec ? prec.hash : '';
        const cree_le = now.toISOString();
        const hash = await sha256(hash_precedent + '|' + numero + '|' + JSON.stringify(Object.assign({ numero, cree_le }, base)));
        tk = this.add('caisse_tickets', Object.assign({ numero, cree_le, hash_precedent, hash }, base));
        lignes.forEach(l => this.add('ventes', { jour: base.jour, article_id: l.article_id || null, libelle: l.libelle, quantite: signe * l.quantite, montant_ttc: signe * Math.round((l.quantite * l.prix - (l.remise || 0)) * 100) / 100, montant_ht: signe * Math.round((l.quantite * l.prix - (l.remise || 0)) / (1 + l.tva / 100) * 100) / 100, taux_tva: l.tva, source: 'caisse', ticket_id: tk.id }));
      }
      this.journalCaisse(type === 'avoir' ? 'avoir' : 'ticket', (type === 'avoir' ? 'Avoir n° ' : 'Ticket n° ') + tk.numero + ' · ' + S.eur2(tk.total_ttc));
      if (commande_id) this.upd('caisse_commandes', commande_id, { statut: 'encaissee' });
      this.emettre('caisse.' + type, 'caisse', { ticket_id: tk.id, total_ttc: tk.total_ttc, lignes, client_id, reservation_id, table_nom });
      return tk;
    },
    async journalCaisse(code, libelle, donnees = {}) {
      const t = this.t('caisse_journal'), prec = t.reduce((a, x) => (!a || x.numero > a.numero ? x : a), null);
      const numero = (prec ? prec.numero : 0) + 1, hash_precedent = prec ? prec.hash : '', cree_le = new Date().toISOString();
      const r = { id: S.uid(), etablissement_id: D.actif, numero, code, libelle, donnees, cree_le, hash_precedent, hash: '' };
      t.push(r);
      r.hash = await sha256(hash_precedent + '|' + numero + '|' + JSON.stringify({ code, libelle, donnees, cree_le }));
      this.sauver();
    },
    async verifierCaisse() {
      const tk = this.all('caisse_tickets', x => !x.importe).sort((a, b) => a.numero - b.numero), err = [];
      let prec = null;
      for (const t of tk) {
        if (prec && t.hash_precedent !== prec.hash) err.push('Ticket ' + t.numero + ' : chaînage rompu');
        if (prec && t.numero !== prec.numero + 1) err.push('Ticket ' + t.numero + ' : trou de numérotation');
        const base = { type: t.type, mode: t.mode, jour: t.jour, lignes: t.lignes, total_ttc: t.total_ttc, total_ht: t.total_ht, total_tva: t.total_tva, detail_tva: t.detail_tva, reglements: t.reglements, couverts: t.couverts, table_nom: t.table_nom, salarie_id: t.salarie_id, client_id: t.client_id, commande_id: t.commande_id, ticket_origine: t.ticket_origine, motif: t.motif };
        const h = await sha256(t.hash_precedent + '|' + t.numero + '|' + JSON.stringify(Object.assign({ numero: t.numero, cree_le: t.cree_le }, base)));
        if (h !== t.hash) err.push('Ticket ' + t.numero + ' : empreinte invalide');
        prec = t;
      }
      return { ok: !err.length, tickets: tk.length, erreurs: err };
    },

    // ------------------------------------------------ établissements
    ajouterEtablissement(nom) {
      const id = S.uid(), cur = this.E();
      D.etabs[id] = { org: cur.org, etab: { id, organisation_id: cur.org.id, nom, reglages: {}, caisse_certifiee: false }, t: {} };
      const prev = D.actif; D.actif = id;
      MODULES.forEach(m => this.add('modules_actifs', { module: m, actif: true }));
      this.permissionsParDefaut();
      this.add('membres', { nom: 'Vous', email: '', role: 'gerant', actif: true });
      D.actif = prev; this.sauver();
      return id;
    },
    permissionsParDefaut() {
      ['directeur', 'manager', 'salarie'].forEach(r => MOD_PERM.forEach(m => this.add('permissions', {
        role: r, module: m,
        lire: r !== 'salarie' || ['accueil', 'planning', 'caisse', 'hygiene', 'reservations', 'carte'].includes(m),
        modifier: r === 'directeur' ? m !== 'reglages' : r === 'manager' ? !['reglages', 'equipe', 'compta'].includes(m) : ['caisse', 'hygiene', 'reservations'].includes(m),
        valider: r === 'directeur' ? !['reglages', 'equipe'].includes(m) : false,
      })));
    },
    exporter() { const E = this.E(); return JSON.stringify({ exporte_le: new Date().toISOString(), organisation: E.org, etablissement: E.etab, donnees: E.t }, null, 1); },
    demanderSuppression() { this.etab().supprime_le = new Date().toISOString(); const autre = this.etabs()[0]; if (autre) D.actif = autre.id; this.sauver(); return !!autre; },
    reinitialiser() { localStorage.removeItem(CLE); location.reload(); },

    // ------------------------------------------------ persistance
    sauver() { if (this.pilote !== 'local') return; clearTimeout(tSave); tSave = setTimeout(() => { try { localStorage.setItem(CLE, JSON.stringify(D)); } catch (e) { S.toast('Stockage du navigateur plein'); } }, 150); },
    distant(op, table, row, patch) {
      if (this.pilote !== 'supabase' || !this.sb || table.startsWith('caisse_tickets') || table === 'journal_audit') return;
      const r = Object.assign({}, row); delete r.exemple;
      const q = op === 'insert' ? this.sb.from(table).insert(r) : this.sb.from(table).update(patch || r).eq('id', row.id);
      q.then(({ error }) => { if (error) { console.warn(table, error); S.toast('Non enregistré sur le serveur : ' + (error.message || table)); } });
    },
    async init() {
      if (this.pilote === 'supabase') return this.initSupabase();
      try { D = JSON.parse(localStorage.getItem(CLE)) || D; } catch (e) { }
      if (!D.actif || !D.etabs[D.actif]) {
        const copie = await (await fetch('data/bistrot-copie.json')).json();
        D = { etabs: {}, actif: copie.etablissement.id };
        D.etabs[D.actif] = { org: copie.organisation, etab: Object.assign({ reglages: {} }, copie.etablissement), t: {} };
        this.remplir(copie);
        D.etabs[D.actif].etab.reglages.copie_le = copie._source.copie_le;
        localStorage.setItem(CLE, JSON.stringify(D));
      }
    },
    async initSupabase() {
      const cfg = window.SUITE_CONFIG;
      await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
      this.sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
      const { data: { session } } = await this.sb.auth.getSession();
      if (!session) { await S.ia.connexion(this.sb); return new Promise(() => { }); }
      const { data: mem } = await this.sb.from('membres').select('etablissement_id, role').eq('utilisateur_id', session.user.id);
      for (const m of mem || []) {
        const { data: e } = await this.sb.from('etablissements').select('*').eq('id', m.etablissement_id).single();
        const { data: o } = await this.sb.from('organisations').select('*').eq('id', e.organisation_id).single();
        D.etabs[e.id] = { org: o, etab: e, t: {}, role: m.role };
      }
      D.actif = Object.keys(D.etabs)[0];
      if (!D.actif) throw new Error('Aucun établissement pour ce compte');
      await Promise.all(TABLES.map(async t => { const { data } = await this.sb.from(t).select('*').eq('etablissement_id', D.actif).is('supprime_le', null).limit(5000); this.E().t[t] = data || []; }));
    },

    // ------------------------------------------------ premier remplissage : copie du Bistrot + exemples
    remplir(c) {
      const A = (t, r) => this.add(t, r), r = rng(17), auj = S.today();
      MODULES.forEach(m => A('modules_actifs', { module: m, actif: true }));
      this.permissionsParDefaut();
      A('membres', { nom: 'yannis', email: '', role: 'gerant', actif: true });
      A('membres', { nom: 'Karim B.', email: '', role: 'manager', actif: true, exemple: true });
      A('membres', { nom: 'Tom R.', email: '', role: 'salarie', actif: true, exemple: true });
      const e = this.etab();
      e.reglages = Object.assign({ heure_bascule: 5, charges: 1.4, ton: 'chaleureux', signature: "L'équipe du Bistrot", email_factures: 'factures-lebistrot@suite.exemple', alerte_food_cost: 32, alerte_masse_salariale: 38, coef_vin: 3.2, coef_verre: 4, demande_avis: true, ia_seul: [] }, e.reglages);

      // Salariés et planning : copie de Schedule
      c.salaries.forEach(s => this.t('salaries').push(Object.assign({ organisation_id: this.org().id, etablissement_id: D.actif, cree_le: new Date().toISOString(), supprime_le: null }, s)));
      e.reglages.semaine_type = c.semaine_type;
      const lun = S.monday(auj);
      [-7, 0].forEach(off => {
        const w = S.addD(lun, off);
        A('semaines', { semaine: w, publie_le: new Date(Date.now() + 5000).toISOString() });  // envoyé : seules les modifications ultérieures déclenchent l'alerte de prévenance
        c.semaine_type.forEach(x => {
          const jour = S.addD(w, x.jour_semaine), passe = jour < auj;
          const dec = () => S.pad(Math.floor(r() * 3) * 5);
          A('creneaux', { salarie_id: x.salarie_id, jour, debut: x.debut, fin: x.fin, pause_min: x.pause_min, pause_heure: x.pause_heure, reel_debut: passe ? x.debut.slice(0, 3) + dec() : null, reel_fin: passe ? x.fin.slice(0, 3) + dec() : null });
        });
      });
      const sal = this.all('salaries');
      A('demandes', { salarie_id: sal[2].id, type: 'Congés payés', du: S.addD(lun, 21), au: S.addD(lun, 25), statut: 'en_attente', commentaire: 'Fêtes en famille', exemple: true });
      A('demandes', { salarie_id: sal[4].id, type: 'Repos / jour off', du: S.addD(lun, 12), au: S.addD(lun, 12), statut: 'acceptee', exemple: true });

      // Catalogue : copie de la caisse
      c.articles.forEach(a => this.t('articles').push(Object.assign({ organisation_id: this.org().id, etablissement_id: D.actif, cree_le: new Date().toISOString(), supprime_le: null, unite: 'u' }, a)));
      // Tickets et clôtures : copie de l'export fiscal (inaltérables dans la caisse actuelle ; ici en lecture)
      c.caisse_tickets.forEach(t => this.t('caisse_tickets').push(Object.assign({ etablissement_id: D.actif, organisation_id: this.org().id }, t)));
      c.caisse_clotures.forEach(t => this.t('caisse_clotures').push(Object.assign({ etablissement_id: D.actif, organisation_id: this.org().id }, t)));
      A('caisse_appareils', { nom: 'tablette master comptoir', autorise: true, autorise_le: '2026-12-06T12:18:25Z' });
      A('caisse_appareils', { nom: 'téléphone yannis', autorise: true, autorise_le: '2026-12-06T22:01:43Z' });
      this.t('caisse_tickets').forEach(t => t.lignes.forEach(l => this.t('ventes').push({ id: S.uid(), etablissement_id: D.actif, jour: t.jour, libelle: l.libelle, quantite: l.quantite, montant_ttc: l.montant || l.quantite * l.prix, montant_ht: (l.quantite * l.prix) / (1 + l.tva / 100), taux_tva: l.tva, source: 'caisse', ticket_id: t.id, supprime_le: null })));

      // ---------------- exemples (marqués) pour faire vivre les modules ----------------
      const X = { exemple: true };
      const fM = A('fournisseurs', Object.assign({ nom: 'Metro Lyon', email_commande: 'commandes@metro.exemple', jours_livraison: ['mardi', 'vendredi'], delai_jours: 1 }, X));
      const fP = A('fournisseurs', Object.assign({ nom: 'Pomona Terre Azur', email_commande: 'lyon@pomona.exemple', jours_livraison: ['lundi', 'mercredi', 'vendredi'], delai_jours: 1 }, X));
      const fB = A('fournisseurs', Object.assign({ nom: 'Boucherie de la Croix-Rousse', email_commande: 'boucherie@exemple.fr', jours_livraison: ['mardi', 'jeudi', 'samedi'], delai_jours: 1 }, X));
      const fV = A('fournisseurs', Object.assign({ nom: 'Cave Beaujolaise', email_commande: 'pro@cave.exemple', jours_livraison: ['jeudi'], delai_jours: 3 }, X));
      const zones = ['Chambre froide', 'Réserve sèche', 'Congélateur', 'Bar', 'Cave'];
      zones.forEach((z, i) => A('emplacements_stock', { nom: z, ordre: i }));
      const P = {};
      [['Beurre doux', 'kg', 9.8, fM, 'Chambre froide', 3, 8], ['Crème 35 %', 'l', 4.6, fM, 'Chambre froide', 4, 10], ['Œufs plein air', 'u', 0.32, fP, 'Chambre froide', 60, 180],
      ['Pommes de terre', 'kg', 1.1, fP, 'Réserve sèche', 15, 40], ['Oignons', 'kg', 1.4, fP, 'Réserve sèche', 5, 12], ['Salade frisée', 'u', 1.6, fP, 'Chambre froide', 6, 15],
      ['Lardons fumés', 'kg', 8.9, fB, 'Chambre froide', 2, 5], ['Entrecôte', 'kg', 32.5, fB, 'Chambre froide', 4, 9], ['Andouillette 5A', 'u', 4.2, fB, 'Chambre froide', 10, 25],
      ['Quenelles de brochet', 'u', 2.1, fM, 'Chambre froide', 15, 40], ['Saumon frais', 'kg', 21, fP, 'Chambre froide', 2, 5], ['Chocolat noir 70 %', 'kg', 14.5, fM, 'Réserve sèche', 1, 3],
      ['Pralines roses', 'kg', 18, fM, 'Réserve sèche', 1, 2], ['Farine T55', 'kg', 0.9, fM, 'Réserve sèche', 5, 15], ['Lait entier', 'l', 1.05, fM, 'Chambre froide', 6, 18], ['Pain de campagne', 'u', 2.4, fP, 'Réserve sèche', 8, 20],
      ['Fût bière 30 l', 'u', 98, fM, 'Bar', 1, 3], ['Café grains', 'kg', 19.5, fM, 'Bar', 2, 5]].forEach(([nom, u, prix, f, zone, seuil, cible]) => {
        const a = A('articles', Object.assign({ type: 'produit', nom, categorie: 'Achats', unite: u, taux_tva: 5.5, prix_achat_ht: prix, fournisseur_id: f.id, zone_stock: zone }, X));
        P[nom] = a;
        A('seuils', { article_id: a.id, seuil, quantite_cible: cible });
        A('mouvements_stock', { article_id: a.id, quantite: Math.round(cible * (0.25 + r() * 0.8) * 10) / 10, type: 'inventaire', origine: 'Inventaire du 1er décembre' });
        A('historique_prix', { article_id: a.id, fournisseur_id: f.id, prix_ht: prix, jour: S.addD(auj, -40) });
      });
      // Fiches techniques : déstockage à chaque vente en caisse
      const art = n => this.all('articles').find(a => a.nom === n);
      const fiche = (plat, ings) => { const a = art(plat); if (!a) return; const f = A('fiches_techniques', { article_id: a.id, portions: 1 }); ings.forEach(([n, q]) => A('ingredients_fiche', { fiche_id: f.id, article_id: P[n].id, quantite: q, unite: P[n].unite })); };
      fiche('Andouillette 5A, sauce moutarde', [['Andouillette 5A', 1], ['Crème 35 %', 0.05], ['Pommes de terre', 0.25], ['Beurre doux', 0.02]]);
      fiche('Entrecôte 300 g', [['Entrecôte', 0.32], ['Pommes de terre', 0.3], ['Beurre doux', 0.03]]);
      fiche('Quenelle de brochet, sauce Nantua', [['Quenelles de brochet', 2], ['Crème 35 %', 0.08], ['Beurre doux', 0.02]]);
      fiche('Salade lyonnaise', [['Salade frisée', 0.5], ['Lardons fumés', 0.08], ['Œufs plein air', 1], ['Pain de campagne', 0.1]]);
      fiche('Œuf mayo', [['Œufs plein air', 2]]);
      fiche('Mousse au chocolat', [['Chocolat noir 70 %', 0.05], ['Œufs plein air', 1.5]]);
      fiche('Tarte aux pralines', [['Pralines roses', 0.06], ['Farine T55', 0.04], ['Beurre doux', 0.02], ['Crème 35 %', 0.04]]);
      fiche('Poisson du marché', [['Saumon frais', 0.18], ['Pommes de terre', 0.2], ['Beurre doux', 0.03]]);

      // Ventes d'exemple des 35 derniers jours (pour CA, ratios et propositions)
      const vendus = this.all('articles', a => a.vendu_en_caisse);
      for (let i = 35; i >= 0; i--) {
        const j = S.addD(auj, -i), dow = (S.pd(j).getDay() + 6) % 7; if (dow === 6) continue; // fermé le dimanche
        if (this.t('ventes').some(v => v.jour === j && !v.exemple)) continue;
        const n = i === 0 ? 25 : [55, 70, 75, 80, 110, 125][dow] || 60;
        for (let k = 0; k < n; k++) { const a = vendus[Math.floor(r() * vendus.length)], q = 1 + (r() < .2 ? 1 : 0); this.t('ventes').push({ id: S.uid(), etablissement_id: D.actif, jour: j, article_id: a.id, libelle: a.nom, quantite: q, montant_ttc: q * a.prix_vente_ttc, montant_ht: q * a.prix_vente_ttc / (1 + a.taux_tva / 100), taux_tva: a.taux_tva, source: i ? 'chift' : 'caisse', exemple: true, supprime_le: null }); }
      }

      // Cave : vins de la caisse détaillés
      [['Brouilly', 'Château de la Chaize', 'Brouilly', 2023, 'rouge', 'Beaujolais', 7.9, 24, 'Casier A1'], ['Morgon (75 cl)', 'Domaine Lapierre', 'Morgon', 2022, 'rouge', 'Beaujolais', 10.5, 18, 'Casier A2'],
      ['Côtes-du-Rhône', 'Domaine de la Janasse', 'Côtes-du-Rhône', 2022, 'rouge', 'Rhône', 6.2, 30, 'Casier B1'], ['Saint-Joseph', 'Domaine Courbis', 'Saint-Joseph', 2021, 'rouge', 'Rhône', 13.8, 9, 'Casier B2'],
      ['Crozes-Hermitage (75 cl)', 'Domaine Combier', 'Crozes-Hermitage', 2022, 'rouge', 'Rhône', 12.2, 11, 'Casier B3'], ['Mâcon-Villages', 'Domaine Guillot-Broux', 'Mâcon-Villages', 2023, 'blanc', 'Bourgogne', 7.4, 20, 'Casier C1'],
      ['Saint-Véran (75 cl)', 'Domaine Corsin', 'Saint-Véran', 2023, 'blanc', 'Bourgogne', 11.4, 4, 'Casier C2'], ['Rosé de Provence', 'Château Saint-Baillon', 'Côtes de Provence', 2024, 'rosé', 'Provence', 6.8, 14, 'Casier D1'],
      ['Champagne brut (75 cl)', 'Champagne Vincent Couche', 'Champagne', null, 'effervescent', 'Champagne', 24, 6, 'Frigo bar']].forEach(([n, dom, app, mil, coul, reg, pa, q, emp]) => {
        const a = art(n); if (!a) return;
        A('vins', Object.assign({ article_id: a.id, domaine: dom, appellation: app, millesime: mil, couleur: coul, region: reg, prix_achat_ht: pa, coefficient: 3.2, quantite: q, emplacement: emp, au_verre: /verre/.test(a.categorie), prix_vente_ttc: a.categorie === 'Vins au verre' ? null : a.prix_vente_ttc, prix_verre_ttc: a.categorie === 'Vins au verre' ? a.prix_vente_ttc : null }, X));
      });

      // Hygiène
      [['Chambre froide positive', 0, 4], ['Frigo du passe', 0, 4], ['Congélateur', -25, -18], ['Frigo bar', 0, 6]].forEach(([nom, min, max]) => {
        const eq = A('equipements_froid', { nom, min_c: min, max_c: max });
        for (let i = 6; i >= 1; i--) A('releves_temperature', Object.assign({ equipement_id: eq.id, valeur: Math.round((min + (max - min) * (0.3 + r() * 0.5)) * 10) / 10, conforme: true, releve_par: i % 2 ? 'Karim B.' : 'Léa M.', cree_le: new Date(Date.now() - i * 864e5 + 3600e3 * 10).toISOString() }, X));
      });
      ['Plans de travail et planches', 'Trancheuse', 'Sols de la cuisine', 'Poignées de portes et frigos', 'Hotte (filtres)', 'Vidage poubelles et bacs'].forEach((l, i) => A('taches_nettoyage', { libelle: l, frequence: i === 4 ? 'hebdomadaire' : 'quotidienne', zone: 'Cuisine' }));
      A('lots', Object.assign({ article_id: P['Saumon frais'].id, produit: 'Saumon frais', numero_lot: 'SAU-2612-118', dlc: S.addD(auj, 3), fournisseur_id: fP.id, temperature_reception: 2.8, conforme: true, recu_le: new Date(Date.now() - 2 * 864e5).toISOString() }, X));
      A('lots', Object.assign({ article_id: P['Andouillette 5A'].id, produit: 'Andouillette 5A', numero_lot: 'AND-49-2207', dlc: S.addD(auj, 8), fournisseur_id: fB.id, temperature_reception: 3.1, conforme: true, recu_le: new Date(Date.now() - 2 * 864e5).toISOString() }, X));
      A('lots', Object.assign({ article_id: P['Crème 35 %'].id, produit: 'Crème 35 %', numero_lot: 'L6338A', dlc: S.addD(auj, 12), fournisseur_id: fM.id, temperature_reception: 3.6, conforme: true, recu_le: new Date(Date.now() - 2 * 864e5).toISOString() }, X));

      // Réservations
      for (let i = 1; i <= 14; i++) A('tables_salle', { nom: 'T' + i, places: i % 5 === 0 ? 6 : i % 3 === 0 ? 4 : 2, x: (i - 1) % 5, y: Math.floor((i - 1) / 5) });
      const T = n => this.all('tables_salle').find(t => t.nom === n).id;
      const resa = (h, nom, c, t, o = {}) => A('reservations', Object.assign({ nom, couverts: c, debut: new Date(S.pd(auj).getTime() + h * 3600e3).toISOString(), table_id: T(t), statut: 'confirmee', source: 'lien' }, o, X));
      resa(12.25, 'Martin', 4, 'T6', { allergies: 'Arachides (1 personne)', garantie_carte: true, acompte_centimes: 2150, source: 'google' });
      resa(12.5, 'Durand', 2, 'T2', { source: 'telephone' });
      resa(19.5, 'Moreau', 6, 'T10', { garantie_carte: true, acompte_centimes: 6000 });
      resa(20, 'Lefèvre', 2, 'T4', { allergies: 'Sans gluten' });
      resa(20.5, 'Bernard', 5, 'T5', { source: 'google' });
      resa(21, 'Petit', 4, 'T9');

      // La Carte : construite depuis le catalogue de la caisse
      const ALL = { 'Œuf mayo': ['oeufs', 'moutarde'], 'Salade lyonnaise': ['oeufs', 'gluten', 'moutarde'], 'Cervelas pistaché': ['fruits_coque', 'gluten'], 'Gâteau de foies de volaille': ['oeufs', 'lait'], 'Terrine maison': ['oeufs'], 'Velouté du moment': ['lait', 'celeri'],
        'Andouillette 5A, sauce moutarde': ['moutarde', 'lait'], 'Quenelle de brochet, sauce Nantua': ['poissons', 'crustaces', 'gluten', 'oeufs', 'lait'], 'Burger du Bistrot': ['gluten', 'lait', 'sesame', 'moutarde'], 'Tablier de sapeur': ['gluten', 'oeufs', 'moutarde'],
        'Mousse au chocolat': ['oeufs', 'lait'], 'Tarte aux pralines': ['gluten', 'lait', 'fruits_coque'], 'Crème brûlée': ['oeufs', 'lait'], 'Île flottante': ['oeufs', 'lait'], 'Café gourmand': ['gluten', 'lait', 'oeufs'], 'Cervelle de canut': ['lait'], 'Saint-Marcellin': ['lait'], 'Assiette de fromages': ['lait'], 'Poisson du marché': ['poissons', 'lait'], 'Risotto végétarien': ['lait', 'celeri'] };
      const ORIG = { 'Entrecôte 300 g': 'Bœuf né, élevé et abattu en France', 'Burger du Bistrot': 'Bœuf né, élevé et abattu en France', 'Andouillette 5A, sauce moutarde': 'Porc origine France', 'Tablier de sapeur': 'Bœuf origine France', 'Cervelas pistaché': 'Porc origine France' };
      const cartes = { food: ['Entrées', 'Plats', 'Fromages', 'Desserts'], vins: ['Vins au verre', 'Pots & bouteilles'], softs: ['Softs', 'Boissons chaudes', 'Bières', 'Apéritifs'] };
      Object.entries(cartes).forEach(([type, rubs]) => {
        const ca = A('cartes', { nom: { food: 'Carte du Bistrot', vins: 'Les vins', softs: 'Boissons' }[type], type, publiee_le: '2026-12-01T10:00:00Z' });
        rubs.forEach((rn, i) => { const ru = A('rubriques', { carte_id: ca.id, nom: rn, ordre: i }); vendus.filter(a => a.categorie === rn).forEach((a, k) => A('elements_carte', { rubrique_id: ru.id, article_id: a.id, nom: a.nom, prix_ttc: a.prix_vente_ttc, allergenes: ALL[a.nom] || [], origine_viande: ORIG[a.nom] || null, ordre: k, visible: true })); });
      });

      // Clients, fidélité, avis
      const cl = [['Claire Martin', true], ['Julien Moreau', true], ['Sophie Bernard', false], ['Marc Lefèvre', true], ['Nadia Petit', true], ['Paul Durand', false]].map(([n, ok], i) => A('clients', Object.assign({ nom: n, email: n.split(' ')[0].toLowerCase() + '@exemple.fr', consentement_marketing: ok, consentement_le: ok ? '2026-10-0' + (i + 1) + 'T12:00:00Z' : null, origine: 'Les Fidèles' }, X)));
      cl.forEach((c, i) => { A('cartes_fidelite', { client_id: c.id, numero: 'BIS-' + (1040 + i), wallet: i % 2 ? 'Google Wallet' : 'Apple Wallet', points: [120, 45, 230, 15, 80, 60][i] }); });
      A('cartes_cadeaux', Object.assign({ code: 'CAD-7K2Q', montant_initial: 80, solde: 80, expire_le: S.addD(auj, 365), client_id: cl[0].id }, X));
      const av = [['google', 'Marie L.', 3, "Plats très bons, mais une longue attente entre l'entrée et le plat samedi soir.", 1, false], ['google', 'Thomas G.', 5, 'Andouillette parfaite, accueil adorable. Le vrai bouchon comme on les aime.', 2, false],
      ['tripadvisor', 'Anne-So', 4, 'Très bonne quenelle, carte des vins du coin bien choisie. Un peu bruyant.', 4, false], ['google', 'Client anonyme', 1, "J'ai été malade après le repas, c'est inadmissible.", 0, true]];
      av.forEach(([s, a, n, t, d, risque]) => A('avis', Object.assign({ source: s, auteur: a, note: n, texte: t, publie_le: new Date(Date.now() - d * 864e5).toISOString(), a_risque: risque }, X)));
      for (let i = 0; i < 38; i++) A('avis', { source: i % 4 ? 'google' : 'tripadvisor', auteur: 'Client ' + (i + 1), note: [5, 5, 4, 5, 4, 5, 3, 5][i % 8], texte: '', publie_le: new Date(Date.now() - (6 + i * 3) * 864e5).toISOString(), exemple: true, reponse_publiee: true });

      // Propositions en attente (« À valider ») et remontées de la nuit
      const fac = A('factures_achat', Object.assign({ fournisseur_id: fP.id, numero: 'PTA-26-118842', date_facture: S.addD(auj, -1), echeance: S.addD(auj, 29), total_ht: 412.6, total_ttc: 435.29, statut: 'a_valider', source: 'email', lue_par_ia: true }, X));
      [['Saumon frais', 4, 23.4, 21], ['Salade frisée', 12, 1.6, 1.6], ['Pommes de terre', 25, 1.1, 1.1], ['Œufs plein air', 180, 0.36, 0.32]].forEach(([n, q, p, pp]) => A('lignes_facture', { facture_id: fac.id, article_id: P[n].id, libelle: n, quantite: q, unite: P[n].unite, prix_unitaire_ht: p, prix_precedent_ht: pp }));
      this.aValider('factures', 'Facture Pomona · 412,60 € HT', 'Lue depuis l’e-mail de cette nuit. Saumon +11,4 %, œufs +12,5 % par rapport aux derniers prix.', { facture_id: fac.id }, 'auto');
      this.aValider('planning', 'Planning de la semaine prochaine', "Proposé d'après la semaine type, les congés validés et le CA prévu. À vérifier puis envoyer à l'équipe.", { semaine: S.addD(lun, 7) });
      this.aValider('avis', 'Réponse à l’avis de Marie L. (3/5)', 'Rédigée dans le ton « chaleureux ».', {});
      this.aValider('commandes', 'Commande Metro pour vendredi', "D'après le stock, les ventes des 4 derniers vendredis et les seuils.", {});
      A('publications', Object.assign({ reseaux: ['instagram', 'facebook'], texte: "Ce midi au Bistrot : quenelle de brochet maison, sauce Nantua, et la tarte aux pralines qui sort du four. On vous garde une table ?", prevue_le: new Date(S.pd(auj).getTime() + 10.5 * 3600e3).toISOString(), statut: 'proposee', propose_par_ia: true }, X));
      A('publications', Object.assign({ reseaux: ['instagram'], texte: "Nouveau au verre : Saint-Joseph 2021 du Domaine Courbis. Fruits noirs, poivre, une belle longueur.", prevue_le: new Date(S.pd(auj).getTime() + 2 * 864e5 + 17 * 3600e3).toISOString(), statut: 'proposee', propose_par_ia: true, parle_alcool: true }, X));
      A('devis', Object.assign({ client_id: cl[1].id, numero: 'DEV-2026-014', objet: 'Repas d’entreprise · privatisation de la salle du fond', date_evenement: S.addD(auj, 23), couverts: 24, statut: 'envoye', versement: 'acompte', versement_pct: 30, total_ht: 1418.18, total_ttc: 1560 }, X));
      const dv = this.all('devis')[0];
      [['Menu Bistrot (entrée, plat, dessert)', 24, 35.45, 10], ['Pot Brouilly 46 cl', 8, 18.33, 20], ['Café', 24, 2, 10]].forEach(([l, q, p, t]) => A('lignes_devis', { devis_id: dv.id, libelle: l, quantite: q, prix_unitaire_ht: p, taux_tva: t }));
      const nuit = new Date(S.pd(auj).getTime() + 2.5 * 3600e3).toISOString();
      [['caisse.cloture', 'caisse', { texte: 'Clôture de la veille reçue', detail: 'CA et TVA envoyés à la Compta, stock décompté' }], ['facture.recue', 'factures', { texte: 'Facture Pomona lue par e-mail', detail: '4 lignes rapprochées du catalogue' }], ['avis.nouveaux', 'avis', { texte: '2 nouveaux avis Google', detail: '1 réponse proposée, 1 avis à risque signalé (pas de réponse auto)' }], ['stock.seuils', 'stock', { texte: '3 produits sous le seuil', detail: 'Une commande Metro est préparée' }]].forEach(([type, source, charge]) => this.t('evenements').push({ id: S.uid(), etablissement_id: D.actif, type, source, charge, cree_le: nuit, nuit: true, traite_par: [], supprime_le: null }));
      A('non_conformites', Object.assign({ description: 'Frigo du passe à 6,2 °C au relevé du soir (porte mal fermée)', action_corrective: 'Joint vérifié, produits contrôlés à cœur, relevé à 3,1 °C une heure après', statut: 'traitee' }, X));
    },
  };

  // ---------------------------------------------------------------- abonnés : ce que la caisse et les modules envoient aux autres
  // Déstockage par les fiches techniques (Stock) et sorties de cave (Cave)
  db.abonner('caisse.vente', ch => {
    ch.lignes.forEach(l => {
      const f = l.article_id && db.all('fiches_techniques', { article_id: l.article_id })[0];
      if (f) db.all('ingredients_fiche', { fiche_id: f.id }).forEach(i => db.add('mouvements_stock', { article_id: i.article_id, quantite: -i.quantite * l.quantite, type: 'vente', origine: 'Caisse · ' + l.libelle, reference_id: ch.ticket_id }));
      const v = l.article_id && db.all('vins', { article_id: l.article_id })[0];
      if (v) { const verre = /verre/i.test((db.get('articles', l.article_id) || {}).categorie || ''); const q = verre ? l.quantite / 6 : l.quantite; db.upd('vins', v.id, { quantite: Math.round((v.quantite - q) * 100) / 100 }); db.add('mouvements_cave', { vin_id: v.id, quantite: -q, type: verre ? 'verre' : 'vente', origine: 'Caisse' }); }
    });
    return 'stock';
  });
  // Points de fidélité
  db.abonner('caisse.vente', ch => {
    if (!ch.client_id) return;
    const c = db.all('cartes_fidelite', { client_id: ch.client_id })[0], pts = Math.floor(ch.total_ttc);
    if (c) db.upd('cartes_fidelite', c.id, { points: c.points + pts });
    db.add('mouvements_points', { client_id: ch.client_id, points: pts, origine: 'Caisse', ticket_id: ch.ticket_id });
    return 'fideles';
  });
  // Demande d'avis (à tous les clients qui l'ont accepté, jamais de filtre sur la satisfaction)
  db.abonner('caisse.vente', ch => {
    if (!ch.client_id || !db.reglage('demande_avis', true)) return;
    const c = db.get('clients', ch.client_id); if (!c || !c.consentement_marketing) return;
    db.add('demandes_avis', { client_id: c.id, ticket_id: ch.ticket_id, canal: 'email', envoyee_le: null });
    return 'avis';
  });
  // Table libérée et acompte déduit (Réservations)
  db.abonner('caisse.vente', ch => { if (ch.reservation_id) { db.upd('reservations', ch.reservation_id, { statut: 'terminee' }); return 'reservations'; } });
  // Carte publiée → articles et prix de la caisse
  db.abonner('carte.publiee', ch => {
    db.all('elements_carte', e => ch.rubriques.includes(e.rubrique_id)).forEach(e => {
      if (e.article_id) { const a = db.get('articles', e.article_id); if (a && (a.prix_vente_ttc !== e.prix_ttc || !a.vendu_en_caisse)) db.upd('articles', a.id, { prix_vente_ttc: e.prix_ttc, vendu_en_caisse: e.visible }); }
      else if (e.visible) { const a = db.add('articles', { type: 'plat', nom: e.nom, categorie: ch.rubriqueNom[e.rubrique_id] || 'Carte', taux_tva: 10, prix_vente_ttc: e.prix_ttc, vendu_en_caisse: true }); db.upd('elements_carte', e.id, { article_id: a.id }); }
    });
    return 'caisse';
  });
  // Facture validée → prix d'achat, historique, entrée en stock
  db.abonner('facture.validee', ch => {
    db.all('lignes_facture', { facture_id: ch.facture_id }).forEach(l => {
      if (!l.article_id) return;
      db.upd('articles', l.article_id, { prix_achat_ht: l.prix_unitaire_ht });
      db.add('historique_prix', { article_id: l.article_id, fournisseur_id: ch.fournisseur_id, prix_ht: l.prix_unitaire_ht, jour: S.today() });
      if (!ch.deja_recu) db.add('mouvements_stock', { article_id: l.article_id, quantite: l.quantite, type: 'entree', origine: 'Facture ' + (ch.numero || '') });
    });
    return 'stock';
  });
  // Réception de commande → stock
  db.abonner('commande.recue', ch => { ch.lignes.forEach(l => db.add('mouvements_stock', { article_id: l.article_id, quantite: l.recu, type: 'entree', origine: 'Réception commande' })); return 'stock'; });
  // Devis signé → besoins en personnel (Planning) et acompte (Compta)
  db.abonner('devis.signe', ch => { db.aValider('planning', 'Renfort pour l’événement du ' + S.dd(ch.date), ch.couverts + ' couverts : l’assistant propose 1 serveur et 1 commis en plus ce jour-là.', { date: ch.date }); return 'planning'; });

  S.db = db;
})();
