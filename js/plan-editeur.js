// Éditeur du plan de salle (espace gérant, sur ordinateur) : salles, tables à placer à la souris, comptoir, murs, zones.
import { sb, traduire, html, brut, toast, confirmer, demander } from './outils.js';

const check = ({ data, error }) => { if (error) throw new Error(traduire(error.message)); return data; };
const GRILLE = 10;
const snap = v => Math.round(v / GRILLE) * GRILLE;
const DECORS = { comptoir: 'Comptoir', mur: 'Mur', zone: 'Zone', plante: 'Plante', porte: 'Porte' };
const FORMES = { carre: 'Carrée', rond: 'Ronde', rect: 'Rectangulaire' };

export function editeurPlan(vue, G, { recharger }) {
  const P = (G.plan ||= { salle: null, sel: null });
  if (!G.salles.some(s => s.id === P.salle)) P.salle = G.salles[0]?.id || null;
  const lecture = !G.admin;

  const salle = () => G.salles.find(s => s.id === P.salle);
  const tables = () => G.tables.filter(t => t.salle_id === P.salle);
  const decors = () => G.decors.filter(d => d.salle_id === P.salle);
  const element = () => (P.sel?.kind === 'table' ? G.tables.find(t => t.id === P.sel.id) : P.sel?.kind === 'decor' ? G.decors.find(d => d.id === P.sel.id) : null);

  function rendre() {
    const s = salle();
    const sansSalle = G.tables.filter(t => !G.salles.some(x => x.id === t.salle_id));
    vue.innerHTML = html`${lecture ? brut('<p class="bandeau">Lecture seule : seuls le gérant et les administrateurs modifient le plan.</p>') : ''}
    <div class="plan-editeur">
      <aside class="pe-salles bloc">
        <h3>Salles</h3>
        ${G.salles.map(x => html`<button class="cat-g ${x.id === P.salle ? 'actif' : ''} ${x.actif ? '' : 'archive'}" data-salle="${x.id}"><i></i><span>${x.nom}</span><small>${G.tables.filter(t => t.salle_id === x.id && t.actif).length}</small></button>`)}
        ${lecture ? '' : brut('<button class="btn ghost" data-pe="nouvelle-salle">＋ Salle</button>')}
        ${s && !lecture ? html`<div class="pe-salle-props">
          <label>Nom<input data-salle-champ="nom" value="${s.nom}" maxlength="20"></label>
          <div class="row"><label>Largeur<input type="number" data-salle-champ="largeur" value="${s.largeur}" min="400" max="4000" step="50"></label>
          <label>Hauteur<input type="number" data-salle-champ="hauteur" value="${s.hauteur}" min="300" max="3000" step="50"></label></div>
          <label class="check"><input type="checkbox" data-salle-champ="actif" ${brut(s.actif ? 'checked' : '')}> Visible sur la caisse</label>
          <div class="actions gauche"><button class="btn petit" data-pe="monter-salle">↑ Monter</button><button class="btn danger petit" data-pe="suppr-salle">Supprimer</button></div>
        </div>` : ''}
        ${sansSalle.length && !lecture ? html`<p class="muted small">${sansSalle.length} table(s) sans salle.</p><button class="btn petit" data-pe="rattacher">Les placer dans cette salle</button>` : ''}
      </aside>
      <section class="pe-centre bloc">
        ${s ? html`<div class="pe-outils">${lecture ? '' : html`
          <button class="btn" data-ajout-table="rond">◯ Table ronde</button><button class="btn" data-ajout-table="carre">▢ Table carrée</button>
          <button class="btn" data-ajout-table="rect">▭ Table rectangulaire</button><span class="sep"></span>
          ${Object.entries(DECORS).map(([k, v]) => html`<button class="btn petit" data-ajout-decor="${k}">＋ ${v}</button>`)}`}
        </div>
        <div class="pe-zone" id="pe-zone"><div class="pe-cadre"><div class="plan" style="width:${s.largeur}px;height:${s.hauteur}px">
          ${decors().map(d => html`<div class="decor decor-${d.type} pe-el ${P.sel?.id === d.id ? 'sel' : ''}" data-kind="decor" data-id="${d.id}" style="left:${d.x}px;top:${d.y}px;width:${d.largeur}px;height:${d.hauteur}px"><span>${d.libelle}</span>${lecture ? '' : brut('<i class="poignee"></i>')}</div>`)}
          ${tables().map(t => html`<div class="t forme-${t.forme} pe-el ${P.sel?.id === t.id ? 'sel' : ''} ${t.actif ? '' : 'inactive'}" data-kind="table" data-id="${t.id}" style="left:${t.x ?? 40}px;top:${t.y ?? 40}px;width:${t.largeur}px;height:${t.hauteur}px">
            <b>${t.nom}</b><small>${t.places} pl.</small>${lecture ? '' : brut('<i class="poignee"></i>')}</div>`)}
        </div></div></div>
        <p class="muted small">Glisse une table pour la déplacer, tire le coin en bas à droite pour l'agrandir. Tout est enregistré automatiquement et visible sur la caisse au prochain chargement.</p>`
        : brut('<p class="muted">Crée ta première salle (ex. Salle, Terrasse) avec « ＋ Salle ».</p>')}
      </section>
      <aside class="pe-props bloc">${brut(panneau())}</aside>
    </div>`;
    ajuster();
  }

  function panneau() {
    const e = element();
    if (!e) return html`<h3>Sélection</h3><p class="muted small">Clique sur une table ou un élément pour le modifier.</p>
      <p class="muted small">${tables().filter(t => t.actif).length} tables, ${tables().filter(t => t.actif).reduce((n, t) => n + t.places, 0)} places dans cette salle.</p>`;
    const dis = lecture ? 'disabled' : '';
    if (P.sel.kind === 'table') return html`<h3>Table ${e.nom}</h3>
      <label>Nom<input data-champ="nom" value="${e.nom}" maxlength="12" ${brut(dis)}></label>
      <label>Places<input type="number" data-champ="places" value="${e.places}" min="1" max="40" ${brut(dis)}></label>
      <label>Forme<select data-champ="forme" ${brut(dis)}>${Object.entries(FORMES).map(([k, v]) => html`<option value="${k}" ${brut(e.forme === k ? 'selected' : '')}>${v}</option>`)}</select></label>
      <div class="row"><label>Largeur<input type="number" data-champ="largeur" value="${e.largeur}" min="40" max="600" step="10" ${brut(dis)}></label>
        <label>Hauteur<input type="number" data-champ="hauteur" value="${e.hauteur}" min="40" max="600" step="10" ${brut(dis)}></label></div>
      <label class="check"><input type="checkbox" data-champ="actif" ${brut(e.actif ? 'checked' : '')} ${brut(dis)}> Active sur la caisse</label>
      ${lecture ? '' : brut('<div class="actions gauche"><button class="btn petit" data-pe="dupliquer">Dupliquer</button><button class="btn danger petit" data-pe="supprimer">Supprimer</button></div>')}`;
    return html`<h3>${DECORS[e.type]}</h3>
      <label>Type<select data-champ="type" ${brut(dis)}>${Object.entries(DECORS).map(([k, v]) => html`<option value="${k}" ${brut(e.type === k ? 'selected' : '')}>${v}</option>`)}</select></label>
      <label>Texte affiché<input data-champ="libelle" value="${e.libelle}" maxlength="30" ${brut(dis)}></label>
      <div class="row"><label>Largeur<input type="number" data-champ="largeur" value="${e.largeur}" min="10" max="4000" step="10" ${brut(dis)}></label>
        <label>Hauteur<input type="number" data-champ="hauteur" value="${e.hauteur}" min="10" max="3000" step="10" ${brut(dis)}></label></div>
      ${lecture ? '' : brut('<div class="actions gauche"><button class="btn danger petit" data-pe="supprimer">Supprimer</button></div>')}`;
  }

  let echelle = 1;
  function ajuster() {
    const zone = vue.querySelector('#pe-zone'); const plan = zone?.querySelector('.plan'); if (!plan) return;
    echelle = Math.min(1, (zone.clientWidth - 4) / plan.offsetWidth);
    plan.style.transform = `scale(${echelle})`;
    const cadre = zone.querySelector('.pe-cadre');
    cadre.style.width = `${plan.offsetWidth * echelle}px`; cadre.style.height = `${plan.offsetHeight * echelle}px`;
  }

  async function enregistrer(kind, id, patch) {
    const table = kind === 'table' ? 'caisse_tables' : 'caisse_decors';
    const liste = kind === 'table' ? G.tables : G.decors;
    const el = liste.find(x => x.id === id);
    const avant = { ...el };
    Object.assign(el, patch);
    try { check(await sb.from(table).update(patch).eq('id', id)); }
    catch (e) { Object.assign(el, avant); toast(/unique|duplicate/.test(e.message) ? 'Ce nom existe déjà.' : e.message, 'err'); rendre(); }
  }

  // ---------------------------------------------------------------- Glisser-déposer et redimensionnement
  let geste = null;
  vue.onpointerdown = e => {
    const el = e.target.closest('.pe-el'); if (!el) return;
    const kind = el.dataset.kind, id = el.dataset.id;
    const obj = (kind === 'table' ? G.tables : G.decors).find(x => x.id === id);
    P.sel = { kind, id };
    vue.querySelectorAll('.pe-el.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel');
    vue.querySelector('.pe-props').innerHTML = panneau();
    if (lecture) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    geste = { el, kind, id, obj, redim: e.target.classList.contains('poignee'), sx: e.clientX, sy: e.clientY,
      x: obj.x ?? 40, y: obj.y ?? 40, w: obj.largeur, h: obj.hauteur, bouge: false };
  };
  vue.onpointermove = e => {
    if (!geste) return;
    const dx = (e.clientX - geste.sx) / echelle, dy = (e.clientY - geste.sy) / echelle;
    if (Math.abs(dx) + Math.abs(dy) > 3) geste.bouge = true;
    const s = salle();
    if (geste.redim) {
      let w = Math.max(geste.kind === 'table' ? 40 : 10, snap(geste.w + dx)), h = Math.max(geste.kind === 'table' ? 40 : 10, snap(geste.h + dy));
      if (geste.kind === 'table' && geste.obj.forme !== 'rect') h = w = Math.max(w, h);
      geste.nw = Math.min(w, s.largeur); geste.nh = Math.min(h, s.hauteur);
      Object.assign(geste.el.style, { width: `${geste.nw}px`, height: `${geste.nh}px` });
    } else {
      geste.nx = Math.max(0, Math.min(s.largeur - geste.w, snap(geste.x + dx)));
      geste.ny = Math.max(0, Math.min(s.hauteur - geste.h, snap(geste.y + dy)));
      Object.assign(geste.el.style, { left: `${geste.nx}px`, top: `${geste.ny}px` });
    }
  };
  vue.onpointerup = async () => {
    const g = geste; geste = null;
    if (!g || !g.bouge) return;
    if (g.redim) await enregistrer(g.kind, g.id, { largeur: g.nw, hauteur: g.nh });
    else await enregistrer(g.kind, g.id, { x: g.nx, y: g.ny });
    vue.querySelector('.pe-props').innerHTML = panneau();
  };

  // ---------------------------------------------------------------- Actions
  function placeLibre(w, h) {
    const s = salle(); const occ = [...tables(), ...decors()];
    for (let y = 30; y + h <= s.hauteur; y += 20) for (let x = 30; x + w <= s.largeur; x += 20) {
      if (!occ.some(o => x < (o.x ?? 0) + o.largeur + 20 && x + w + 20 > (o.x ?? 0) && y < (o.y ?? 0) + o.hauteur + 20 && y + h + 20 > (o.y ?? 0))) return { x, y };
    }
    return { x: 30, y: 30 };
  }

  async function ajouterTable(forme) {
    const noms = G.tables.map(t => t.nom);
    let n = Math.max(0, ...G.tables.map(t => parseInt(String(t.nom).replace(/\D/g, ''), 10) || 0)) + 1;
    while (noms.includes(String(n))) n++;
    const dims = forme === 'rect' ? { largeur: 180, hauteur: 90 } : { largeur: 90, hauteur: 90 };
    const pos = placeLibre(dims.largeur, dims.hauteur);
    try {
      const [t] = check(await sb.from('caisse_tables').insert({ nom: String(n), salle: salle().nom, salle_id: P.salle, places: forme === 'rect' ? 4 : 2, forme, ordre: n, ...dims, ...pos }).select());
      G.tables.push(t); P.sel = { kind: 'table', id: t.id }; rendre();
    } catch (e) { toast(e.message, 'err'); }
  }

  async function ajouterDecor(type) {
    const dims = { comptoir: [320, 70], mur: [400, 14], zone: [360, 240], plante: [50, 50], porte: [90, 20] }[type];
    const pos = placeLibre(dims[0], dims[1]);
    try {
      const [d] = check(await sb.from('caisse_decors').insert({ salle_id: P.salle, type, libelle: type === 'comptoir' ? 'Comptoir' : type === 'zone' ? 'Zone' : '', largeur: dims[0], hauteur: dims[1], ...pos }).select());
      G.decors.push(d); P.sel = { kind: 'decor', id: d.id }; rendre();
    } catch (e) { toast(e.message, 'err'); }
  }

  async function tablesOccupees(ids) {
    if (!ids.length) return [];
    const c = check(await sb.from('caisse_commandes').select('table_id').eq('statut', 'ouverte'));
    return c.filter(x => ids.includes(x.table_id));
  }

  vue.onclick = async e => {
    const s = e.target.closest('[data-salle]'); if (s) { P.salle = s.dataset.salle; P.sel = null; return rendre(); }
    const at = e.target.closest('[data-ajout-table]'); if (at) return ajouterTable(at.dataset.ajoutTable);
    const ad = e.target.closest('[data-ajout-decor]'); if (ad) return ajouterDecor(ad.dataset.ajoutDecor);
    if (!e.target.closest('.pe-el') && e.target.closest('.pe-zone') && P.sel) { P.sel = null; vue.querySelectorAll('.pe-el.sel').forEach(x => x.classList.remove('sel')); vue.querySelector('.pe-props').innerHTML = panneau(); }
    const b = e.target.closest('[data-pe]'); if (!b) return;
    const a = b.dataset.pe;
    try {
      if (a === 'nouvelle-salle') {
        const nom = await demander('Nom de la salle', { placeholder: 'ex. Terrasse, Mezzanine, Bar', obligatoire: true, ok: 'Créer' });
        if (!nom) return;
        const [r] = check(await sb.from('caisse_salles').insert({ nom: nom.slice(0, 20), ordre: G.salles.length }).select());
        G.salles.push(r); P.salle = r.id; P.sel = null; rendre();
      }
      if (a === 'monter-salle') {
        const i = G.salles.findIndex(x => x.id === P.salle); if (i <= 0) return;
        [G.salles[i - 1], G.salles[i]] = [G.salles[i], G.salles[i - 1]];
        await Promise.all(G.salles.map((x, k) => sb.from('caisse_salles').update({ ordre: k }).eq('id', x.id).then(check)));
        rendre();
      }
      if (a === 'suppr-salle') {
        const ids = tables().map(t => t.id);
        if ((await tablesOccupees(ids)).length) return toast('Des tables de cette salle ont une commande en cours.', 'err');
        if (!(await confirmer(`Supprimer la salle « ${salle().nom} »${ids.length ? ` et ses ${ids.length} table(s)` : ''} ? L'historique des ventes est conservé.`, { ok: 'Supprimer', danger: true }))) return;
        if (ids.length) check(await sb.from('caisse_tables').delete().in('id', ids));
        check(await sb.from('caisse_salles').delete().eq('id', P.salle));
        P.salle = null; P.sel = null; await recharger(); editeurPlan(vue, G, { recharger });
      }
      if (a === 'rattacher') {
        const sans = G.tables.filter(t => !G.salles.some(x => x.id === t.salle_id));
        for (const t of sans) { const pos = placeLibre(t.largeur, t.hauteur); Object.assign(t, { salle_id: P.salle, ...pos }); check(await sb.from('caisse_tables').update({ salle_id: P.salle, salle: salle().nom, ...pos }).eq('id', t.id)); }
        rendre();
      }
      if (a === 'dupliquer') {
        const t = element();
        const pos = placeLibre(t.largeur, t.hauteur);
        let n = Math.max(0, ...G.tables.map(x => parseInt(String(x.nom).replace(/\D/g, ''), 10) || 0)) + 1;
        const [r] = check(await sb.from('caisse_tables').insert({ nom: String(n), salle: salle().nom, salle_id: P.salle, places: t.places, forme: t.forme, largeur: t.largeur, hauteur: t.hauteur, ordre: n, ...pos }).select());
        G.tables.push(r); P.sel = { kind: 'table', id: r.id }; rendre();
      }
      if (a === 'supprimer') {
        const el = element();
        if (P.sel.kind === 'table') {
          if ((await tablesOccupees([el.id])).length) return toast('Cette table a une commande en cours.', 'err');
          if (!(await confirmer(`Supprimer la table ${el.nom} ?`, { ok: 'Supprimer', danger: true }))) return;
          check(await sb.from('caisse_tables').delete().eq('id', el.id)); G.tables = G.tables.filter(t => t.id !== el.id);
        } else {
          check(await sb.from('caisse_decors').delete().eq('id', el.id)); G.decors = G.decors.filter(d => d.id !== el.id);
        }
        P.sel = null; rendre();
      }
    } catch (ex) { toast(ex.message, 'err'); }
  };

  vue.onchange = async e => {
    const sc = e.target.dataset.salleChamp;
    if (sc) {
      const v = sc === 'actif' ? e.target.checked : sc === 'nom' ? e.target.value.trim() : Number(e.target.value);
      if (v === '' || (typeof v === 'number' && !v)) return rendre();
      const s = salle(); const avant = s[sc]; s[sc] = v;
      try { check(await sb.from('caisse_salles').update({ [sc]: v }).eq('id', s.id)); if (sc === 'nom') check(await sb.from('caisse_tables').update({ salle: v }).eq('salle_id', s.id)); toast('Enregistré ✓'); }
      catch (ex) { s[sc] = avant; toast(ex.message, 'err'); }
      return rendre();
    }
    const c = e.target.dataset.champ; if (!c || !P.sel) return;
    let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (['places', 'largeur', 'hauteur'].includes(c)) v = Number(v);
    if (c === 'nom' || c === 'libelle') v = String(v).trim();
    if (c === 'nom' && !v) return rendre();
    const patch = { [c]: v };
    if (c === 'forme' && v !== 'rect') { const el = element(); patch.hauteur = patch.largeur = Math.max(el.largeur, el.hauteur) > 200 ? 120 : el.largeur; }
    if (c === 'forme' && v === 'rect') { const el = element(); patch.largeur = Math.max(el.largeur, 160); }
    await enregistrer(P.sel.kind, P.sel.id, patch);
    rendre();
  };

  window.onresize = () => { if (G.onglet === 'plan') ajuster(); };
  rendre();
}
