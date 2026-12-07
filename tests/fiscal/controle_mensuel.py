#!/usr/bin/env python3
"""Contrôle fiscal mensuel (lancé par GitHub Actions le 2 de chaque mois).

1. Lit le résultat des tests fiscaux (fichier journal de tests/fiscal/lancer.sh).
2. Appelle caisse_controle_mensuel() dans Supabase avec le code secret : contrôle des données réelles.
3. Envoie le résumé détaillé à l'adresse e-mail de l'établissement (Gmail, mot de passe d'application),
   avec l'archive du mois en pièce jointe, puis signale l'envoi (caisse_controle_envoye).

Le dépôt est public : AUCUNE donnée de l'établissement n'est écrite dans les journaux de GitHub.
Secrets attendus : CAISSE_CODE_CONTROLE, GMAIL_ADRESSE, GMAIL_MOT_DE_PASSE.
"""
import json, os, re, smtplib, sys, urllib.request, html
from email.message import EmailMessage
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
journal_tests = Path(sys.argv[1] if len(sys.argv) > 1 else 'resultat-tests.txt')
texte = journal_tests.read_text(encoding='utf-8', errors='replace') if journal_tests.exists() else ''
reussis = [l[4:].strip() for l in texte.splitlines() if l.startswith('OK  ')]
echecs = [l.strip() for l in texte.splitlines() if 'ÉCHEC' in l or l.startswith('ERROR') or 'ERREUR' in l]
config = (RACINE / 'js/config.js').read_text(encoding='utf-8')
version = re.search(r"version:\s*'([^']+)'", config).group(1)
url = os.environ.get('CAISSE_URL_ESSAI') or re.search(r"supabaseUrl:\s*'([^']+)'", config).group(1)
cle = re.search(r"supabaseKey:\s*'([^']+)'", config).group(1)
tests_ok = bool(reussis) and not echecs and 'TOUS LES TESTS FISCAUX SONT PASSÉS' in texte
tests = {'ok': tests_ok, 'reussis': len(reussis), 'echecs': len(echecs), 'version': version,
         'commit': os.environ.get('GITHUB_SHA', ''), 'lien': f"{os.environ.get('GITHUB_SERVER_URL', '')}/{os.environ.get('GITHUB_REPOSITORY', '')}/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}"}

# Trace publique et sans donnée de l'établissement : résultat des tests uniquement (garde aussi le dépôt actif)
mois = os.environ.get('MOIS_CONTROLE') or __import__('datetime').date.today().strftime('%Y-%m')
(RACINE / 'controles').mkdir(exist_ok=True)
(RACINE / 'controles' / f'{mois}.md').write_text(
    f"# Contrôle fiscal automatique — {mois}\n\nVersion {version} · commit {tests['commit'][:7]}\n\n"
    f"Tests fiscaux : **{'réussis' if tests_ok else 'EN ÉCHEC'}** ({len(reussis)} réussi(s), {len(echecs)} en échec)\n\n"
    + ''.join(f'- ✓ {t}\n' for t in reussis) + ''.join(f'- ✗ {t}\n' for t in echecs), encoding='utf-8')

code = os.environ.get('CAISSE_CODE_CONTROLE', '').strip()
if not code:
    print('Secret CAISSE_CODE_CONTROLE absent : contrôle des données réelles et e-mail non faits.')
    sys.exit(0 if tests_ok else 1)

def rpc(nom, corps):
    req = urllib.request.Request(f'{url}/rest/v1/rpc/{nom}', data=json.dumps(corps).encode(), method='POST',
                                 headers={'apikey': cle, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        brut = r.read().decode()
        return json.loads(brut) if brut else None

try:
    r = rpc('caisse_controle_mensuel', {'p_code': code, 'p_tests': tests})
except Exception as e:
    print('Contrôle des données réelles impossible (code refusé ou base injoignable).')
    sys.exit(1)

dest = r.get('destinataire')
e = lambda x: html.escape(str(x if x is not None else ''))
lignes = ''.join(
    f"<tr><td style='padding:6px 8px;border-bottom:1px solid #eee;font-size:18px'>{'✅' if c['ok'] else '❌'}</td>"
    f"<td style='padding:6px 8px;border-bottom:1px solid #eee'><b>{e(c['point'])}</b><br><span style='color:#666'>{e(c.get('detail'))}</span>"
    + (''.join(f"<br><span style='color:#b00'>• {e(x)}</span>" for x in c.get('erreurs') or []) )
    + "</td></tr>" for c in r['controles'])
ch = r.get('chiffres_mois') or {}
corps = f"""<div style="font-family:Arial,sans-serif;max-width:720px;color:#222">
<h2 style="margin-bottom:4px">{'✅ Contrôle fiscal mensuel : conforme aux contrôles' if r['ok'] else '❌ Contrôle fiscal mensuel : ANOMALIES à traiter'}</h2>
<p style="color:#555;margin-top:0">{e(r.get('enseigne'))} · {e(r.get('raison_sociale'))} · SIRET {e(r.get('siret'))}<br>
Mois contrôlé : <b>{e(r['mois'])}</b> · contrôle du {e(r['controle_le'])} · logiciel Caisse du Bistrot {e(version)}</p>
<p>Ventes du mois : {e(ch.get('tickets', 0))} ticket(s), {e(ch.get('avoirs', 0))} avoir(s), total {e(ch.get('total_ttc', 0))} € TTC.</p>
<table style="border-collapse:collapse;width:100%">{lignes}</table>
<h3>Tests automatisés ({len(reussis)} réussi(s), {len(echecs)} en échec)</h3>
<p style="color:#555">Ils démontrent, sur une base de test jetable, que les opérations validées ne peuvent être ni modifiées ni supprimées (art. 286-I-3° bis du CGI, BOI-TVA-DECLA-30-10-30). <a href="{e(tests['lien'])}">Détail du lancement</a></p>
<ul style="color:#333;font-size:13px">{''.join(f'<li>✓ {e(t)}</li>' for t in reussis)}{''.join(f'<li style="color:#b00">✗ {e(t)}</li>' for t in echecs)}</ul>
{'<p><b>Pièce jointe : archive fiscale du mois</b> (contenu exact + preuves). Garde-la 6 ans sur au moins deux supports ; vérification : sha256(contenu) = empreinte_sha256.</p>' if r.get('archive') else ''}
<p style="color:#888;font-size:12px">Ce contrôle automatique ne vaut pas certification ni attestation. Documentation : docs/CONFORMITE-FISCALE.md.</p></div>"""

if not dest:
    print("Pas d'adresse e-mail renseignée dans l'espace gérant : e-mail non envoyé.")
    sys.exit(0 if r['ok'] else 1)
exp, mdp = os.environ.get('GMAIL_ADRESSE', '').strip(), os.environ.get('GMAIL_MOT_DE_PASSE', '').replace(' ', '')
if not exp or not mdp:
    print('Secrets GMAIL_ADRESSE / GMAIL_MOT_DE_PASSE absents : e-mail non envoyé.')
    sys.exit(0 if r['ok'] else 1)

m = EmailMessage()
m['Subject'] = f"{'✅' if r['ok'] else '❌ ANOMALIES —'} Contrôle fiscal mensuel de la caisse — {r['mois']}"
m['From'], m['To'] = exp, dest
m.set_content('Résumé du contrôle fiscal mensuel : ouvre ce message en HTML.\n')
m.add_alternative(corps, subtype='html')
a = r.get('archive')
if a:
    m.add_attachment(a['contenu'].encode('utf-8'), maintype='application', subtype='json', filename=f"archive-fiscale-n{a['numero']}-{a['debut']}-contenu.json")
    preuves = {k: v for k, v in a.items() if k != 'contenu'}
    m.add_attachment(json.dumps(preuves, ensure_ascii=False, indent=1).encode('utf-8'), maintype='application', subtype='json',
                     filename=f"archive-fiscale-n{a['numero']}-preuves.json")
try:
    if os.environ.get('SMTP_ESSAI'):   # essai local : serveur SMTP de test, sans chiffrement
        with smtplib.SMTP('localhost', int(os.environ['SMTP_ESSAI']), timeout=30) as s: s.send_message(m)
    else:
        with smtplib.SMTP_SSL('smtp.gmail.com', 465, timeout=60) as s:
            s.login(exp, mdp); s.send_message(m)
except Exception:
    print("Envoi de l'e-mail impossible (vérifie GMAIL_ADRESSE et le mot de passe d'application).")
    sys.exit(1)
if a:
    rpc('caisse_controle_envoye', {'p_code': code, 'p_archive': a['id'], 'p_destinataire': dest})
print('Contrôle fait et e-mail envoyé.')
sys.exit(0 if r['ok'] and tests_ok else 1)
