#!/usr/bin/env python3
"""Construit le site de la suite VENDUE (dossier dist-vente) à partir des deux dépôts, sans rien changer au site du Bistrot.
  python3 vente/construire.py            → refuse s'il manque le nom, la base, l'éditeur…
  python3 vente/construire.py --essai    → valeurs d'exemple, pour les tests
Site : / (accueil), /schedule/, /caisse/<module>/, /suite/ (réglages). La caisse, le site, la boutique et Verbatim n'y sont pas."""
import json, os, re, shutil, sys
ICI = os.path.dirname(os.path.abspath(__file__)); R = os.path.dirname(ICI)
S = os.environ.get('SCHEDULE', os.path.join(R, '..', 'schedule')); D = os.path.join(R, 'dist-vente'); ESSAI = '--essai' in sys.argv
c = json.load(open(os.path.join(ICI, 'config.json'), encoding='utf-8'))
if ESSAI:
    c.update(nom=c['nom'] or 'Suite Essai', supabaseUrl='https://essai.supabase.co', supabaseKey='cle-publique-essai', iaUrl='https://ia.essai.workers.dev', support='support@exemple.fr')
manque = [k for k in ('nom', 'supabaseUrl', 'supabaseKey', 'iaUrl', 'support') if not c[k]] + ([] if ESSAI else ['editeur.' + k for k, v in c['editeur'].items() if not v])
if 'hgxpvmviywaudtrhosdl' in c['supabaseUrl']: sys.exit('Refus : c\'est la base du Bistrot. La version vendue a son propre projet Supabase.')
if manque: sys.exit('Il manque dans vente/config.json : ' + ', '.join(manque))

shutil.rmtree(D, ignore_errors=True); os.makedirs(D + '/caisse')
MODULES = ['hygiene', 'brigade', 'documents', 'carte', 'macom', 'aide']
copie = lambda a, b: shutil.copytree(a, b, dirs_exist_ok=True) if os.path.isdir(a) else (os.makedirs(os.path.dirname(b), exist_ok=True), shutil.copy2(a, b))
for m in MODULES + ['css', 'icons']: copie(f'{R}/{m}', f'{D}/caisse/{m}')
for f in ['applis', 'config', 'outils', 'memo', 'ged', 'signalement', 'impression', 'icones', 'zip']:
    if os.path.exists(f'{R}/js/{f}.js'): copie(f'{R}/js/{f}.js', f'{D}/caisse/js/{f}.js')
copie(f'{R}/js/vendor', f'{D}/caisse/js/vendor')
for f in os.listdir(S):
    if f not in ('supabase', 'tests', 'README.md', 'CLAUDE.md') and not f.startswith('.'): copie(f'{S}/{f}', f'{D}/schedule/{f}')
copie(f'{ICI}/accueil.html', f'{D}/index.html'); copie(f'{ICI}/suite', f'{D}/suite'); copie(f'{ICI}/_headers', f'{D}/_headers')

os.rename(f'{D}/caisse/brigade', f'{D}/caisse/achats')      # « Brigade » reste au Bistrot : trop proche de l'appli Brigad

ecrire = lambda p, t: open(p, 'w', encoding='utf-8').write(t)
lire = lambda p: open(p, encoding='utf-8').read()
j = lambda x: json.dumps(x, ensure_ascii=False)
en_vente = [m for m in c['modules'] if m['prix']]
suite = {'nom': c['nom'], 'modules': c['modules']}
version = re.search(r"version: '([\d.]+)'", lire(f'{S}/js/config.js')).group(1)
ecrire(f'{D}/caisse/js/config.js', f"""// Écrit par vente/construire.py : ne pas modifier ici.
export const CONFIG = {{ logiciel: {j(c['nom'])}, commercial: true, suite: {j(suite)}, version: {j(version)}, supabaseUrl: {j(c['supabaseUrl'])}, supabaseKey: {j(c['supabaseKey'])},
  iaUrl: {j(c['iaUrl'])}, sondesUrl: {j(c['sondesUrl'])}, fideliteSite: null, fideliteFonctions: null, scheduleUrl: location.origin + '/schedule/' }};
""")
t = lire(f'{D}/schedule/js/config.js')
def regle(cle, val):
    global t
    n = re.subn(rf"(\n\s*{cle}: )('[^']*'|true|false|\{{[^}}]*\}})(,)", lambda m: m.group(1) + val + m.group(3), t, count=1)
    assert n[1] == 1, cle; t = n[0]
regle('commercial', f"true,\n  suite: {j(suite)}"); regle('paiementAuto', j(c['paiementAuto'])); regle('support', j(c['support'])); regle('editeur', j(c['editeur']))
regle('etablissement', "'Mon restaurant'"); regle('supabaseUrl', j(c['supabaseUrl'])); regle('supabaseKey', j(c['supabaseKey']))
ecrire(f'{D}/schedule/js/config.js', t)

# Textes propres au Bistrot. Chaque ligne doit encore exister : sinon on s'arrête, pour ne rien laisser passer sans le voir.
N = c['nom']
TEXTES = {
  'achats/index.html': [('Reprises toutes seules de la caisse du Bistrot. Un ancien fichier (L\'Addition, ticket Z) s\'importe encore ici.', 'Fichier ou photo du ticket Z de ta caisse (L\'Addition, Zelty, Lightspeed, SumUp…).'),
    ('Même compte que la caisse et Schedule (gérant ou responsable).', 'Un seul compte pour tous tes modules (gérant ou responsable).'), ('<a class="gear" href="../index.html" title="Espace gérant de la caisse">Caisse ›</a>', ''), ('<a class="btn" href="../index.html">Espace gérant de la caisse</a>', '<a class="btn" href="/">Accueil</a>')],
  'achats/connexion.js': [("(Espace gérant › Accès de l\\'équipe)", "(Réglages › Accès de l\\'équipe)")],
  'macom/index.html': [('ou une vidéo au Bistrot ?', 'ou une vidéo au restaurant ?'), ('#lyon #lyon6 #bistrot', '#restaurant #faitmaison')],
  'macom/macom.js': [("réservée à l\\'équipe du Bistrot.", "réservée à l\\'équipe du restaurant."), ("sur les réseaux du Bistrot", "sur les réseaux du restaurant"), ("'Le Bistrot a le droit", "'Le restaurant a le droit"), ("photo-bistrot-", "photo-"),
    ("R.ville || 'Lyon'", "R.ville || 'France'"), ('« le meilleur de Lyon »', '« le meilleur de la ville »'), ("[new Date(an, 11, 8), 'Fête des Lumières à Lyon (autour du 8 décembre)'],", '')],
  'carte/carte.js': [("R.adresse || 'Lyon'", "R.adresse || 'France'"), ('« le meilleur de Lyon »', '« le meilleur de la ville »')],
  'carte/commun.js': [('titres élégants : le style du Bistrot.', 'titres élégants.')],
  'hygiene/registre-pdf.js': [("depuis l'appli Hygiène du Bistrot.", f"depuis l'appli Hygiène ({N}).")],
  'hygiene/pms.js': [("{ ddpp: '04 72 61 37 00', ddpp_mail: 'ddpp@rhone.gouv.fr', ars: '0 800 32 42 62' };   // Rhône et Auvergne-Rhône-Alpes, vérifiés le 24/12/2026", "{ ddpp: '', ddpp_mail: '', ars: '' };")],
  'aide/index.html': [('Toutes les applis du Bistrot', 'Tous mes modules')],
  'aide/aide.js': [('(Espace gérant › Accès de l\\\'équipe)', '(Réglages › Accès de l\\\'équipe)')],
}
for f, paires in TEXTES.items():
    p = f'{D}/caisse/{f}'; x = lire(p)
    for a, b in paires:
        if a not in x: sys.exit(f'Texte introuvable dans {f} : « {a[:60]} ». Mettre à jour vente/construire.py.')
        x = x.replace(a, b)
    ecrire(p, x)
for d, _, fs in os.walk(D):
    for f in fs:
        if not re.search(r'\.(html|js|webmanifest)$', f) or '/vendor' in d: continue
        p = os.path.join(d, f); x = lire(p); y = x.replace("|| 'Le Bistrot'", "|| 'le restaurant'").replace(' · Le Bistrot', f' · {N}').replace("'Le Bistrot · ", f"'{N} · ").replace('>Le Bistrot<', '><').replace('Même compte que la caisse et Schedule', 'Même compte que Schedule').replace('Même compte que la caisse', 'Même compte que Schedule').replace('{{NOM}}', N)
        if y != x: ecrire(p, y)
# Branches qui ne servent qu'au Bistrot (jamais affichées ici) : réécrites quand même, pour que son nom ne parte pas chez les clients
for f in ['caisse/js/applis.js', 'schedule/js/applis.js', 'caisse/aide/aide.js', 'caisse/achats/connexion.js', 'caisse/js/signalement.js', 'caisse/macom/studio.js', 'schedule/js/registre.js', 'caisse/achats/index.html']:
    x = lire(f'{D}/{f}')
    x = re.sub(r"\n  \{ id: 'fideles'[^\n]*", '', x).replace("/bistrot|petits potins|supabase", "/bistro[t]|petits poti[n]s|supabase")
    for a, b in [(', Les Fidèles du Bistrot', ''), ("[/fideles/, 'Les Fidèles du Bistrot']", "[/fideles/, 'Les Fidèles']"), (", 'Les Fidèles du Bistrot'", ''), ('des applis du restaurant Les Petits Potins (« Le Bistrot », Lyon)', 'des applis du restaurant'),
                 ('Les Petits Potins', 'Chez nous'), ('10 rue de Sèze, 69006 Lyon', '12 rue de la Paix, 75002 Paris'), ('SAS Le Bistrot', 'SAS Mon Restaurant'), ('Caisse du Bistrot', 'Caisse'), ('du Bistrot', 'du restaurant'), ('Le Bistrot', N), ('href="../index.html"', 'href="/"')]:
        x = x.replace(a, b)
    ecrire(f'{D}/{f}', x)
# « Brigade » devient « Achats & Marges » partout où le client le lit ; quand l'appli parle d'elle-même, « Ton appli »
VERBES = r"(?=(?:est là|en tire|imagine|calcule|te |repère|s'appuie|s\\'appuie|compare|prépare|connaîtra|reconnaît|classe|le compare))"
for d, _, fs in os.walk(D):
    for f in fs:
        if not re.search(r'\.(html|js|webmanifest)$', f) or '/vendor' in d: continue
        p = os.path.join(d, f); x = lire(p)
        y = re.sub(r'\bBrigade ' + VERBES, 'Ton appli ', x).replace('par Brigade d', 'par ton appli d').replace('Achats (Brigade et Documents)', 'Achats (factures, marges et documents)')
        y = re.sub(r'\bBrigade\b', 'Achats & Marges', y).replace('../brigade/', '../achats/').replace(r'\/caisse\/brigade/', r'\/caisse\/achats/')
        y = re.sub(r'([:,] )Ton appli', r'\1ton appli', y).replace(' à claude.ai', '')
        y = y.replace('>B</button><h1>Achats', '>A</button><h1>Achats')
        if y != x: ecrire(p, y)
p = f'{D}/schedule/js/gerant.js'; x = lire(p)      # un client peut avoir Hygiène sans Schedule : pas d'alarme sur son équipe
for a, b in [("le planning et l\\'équipe ne peuvent plus être modifiés", "le planning ne peut plus être modifié")]:
    if a not in x: sys.exit('Texte introuvable dans schedule/js/gerant.js')
    x = x.replace(a, b)
ecrire(p, x)
# Fichiers inutiles ou qui parlent de la caisse maison
for f in ['caisse/css/caisse.css', 'caisse/css/gestion.css', 'caisse/css/cuisine.css', 'caisse/css/kiosque.css', 'caisse/css/salle.css', 'caisse/css/marge.css', 'caisse/css/commande.css']:
    if os.path.exists(f'{D}/{f}'): os.remove(f'{D}/{f}')
# Le cache hors ligne : la liste de fichiers du Bistrot ne vaut pas ici
ecrire(f'{D}/caisse/sw.js', "// Version vendue : réseau d'abord, dernière version gardée en secours\nconst C = 'suite-%s';\nself.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('suite-') && n !== C).map(n => caches.delete(n)))).then(() => self.clients.claim())));\nself.addEventListener('fetch', e => { if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;\n  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const x = r.clone(); caches.open(C).then(c => c.put(e.request, x)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }))); });\n" % version)

# ------------------------------------------------------------------ Contrôle : rien du Bistrot, tous les fichiers appelés existent
INTERDIT = re.compile(r"(?-i:\bBrigade\b)|caisse/brigade|ddpp du rh[oô]ne|ddpp@rhone|claude\.ai|petits potins|rue de s[èe]ze|fideles-du-seze|holding|yannis|vacherie|hgxpvmviywaudtrhosdl|aypsqrhj|le-bistrot\.pages|du Bistrot|au Bistrot|Le Bistrot", re.I)
fautes = []
for d, _, fs in os.walk(D):
    for f in fs:
        p = os.path.join(d, f)
        if '/vendor' in d or not re.search(r'\.(html|js|css|webmanifest)$', f): continue
        x = lire(p); rel = os.path.relpath(p, D)
        sans = re.sub(r'/\*.*?\*/|<!--.*?-->', '', x, flags=re.S); sans = re.sub(r'(^|\s)//(?!\S*\.\S+/)[^\n]*', '', sans)
        if rel == 'caisse/aide/guide.js': sans = ''        # filtré à l'affichage (aide.js), vérifié par tests/suite/aide.mjs
        for l in sans.split('\n'):
            for m in INTERDIT.finditer(l): fautes.append(f'{rel} : …{l[max(0, m.start() - 50):m.end() + 40].strip()}…')
        for m in re.finditer(r"""(?:from |import\(|import )['"](\.[^'"]+)['"]|(?:src|href)=["'](?!https?:|#|data:|mailto:|\$|/|javascript)([^"'#?$]+\.(?:js|css|svg|png|webmanifest|html))""", x):
            q = os.path.normpath(os.path.join(d, m.group(1) or m.group(2)))
            if not os.path.exists(q) and not (m.group(2) and f.endswith('.js') and os.path.exists(os.path.join(os.path.dirname(d), m.group(2)))): fautes.append(f'{rel} : fichier absent {m.group(1) or m.group(2)}')
if fautes: sys.exit('À corriger :\n' + '\n'.join(sorted(set(fautes))))
print(f"Suite « {N} » construite : {sum(len(f) for _, _, f in os.walk(D))} fichiers ; {len(en_vente)} module(s) avec un prix : {', '.join(m['nom'] for m in en_vente)}")
