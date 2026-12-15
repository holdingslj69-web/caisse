#!/usr/bin/env python3
"""Sauvegarde par e-mail : copie de chaque journée clôturée (lancé toutes les heures par GitHub Actions).

1. Demande à Supabase les journées à envoyer (caisse_sauvegardes_a_faire, avec le code secret du contrôle fiscal).
2. Pour chacune : récupère la copie complète (caisse_sauvegarde_contenu), l'envoie par e-mail (Gmail, mot de passe
   d'application) avec trois pièces jointes : la copie exacte (JSON, chaînage et signatures compris), les notes en
   tableau (CSV, s'ouvre dans Excel ou Google Sheets) et un fichier d'explication.
3. Signale le résultat (caisse_sauvegarde_resultat) : un envoi réussi est inscrit au journal sécurisé de la caisse.

Le dépôt est public : AUCUNE donnée de l'établissement n'est écrite dans les journaux de GitHub.
Secrets attendus (les mêmes que le contrôle mensuel) : CAISSE_CODE_CONTROLE, GMAIL_ADRESSE, GMAIL_MOT_DE_PASSE.
"""
import csv, hashlib, html, io, json, os, re, smtplib, sys, urllib.request
from email.message import EmailMessage
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
config = (RACINE / 'js/config.js').read_text(encoding='utf-8')
version = re.search(r"version:\s*'([^']+)'", config).group(1)
url = os.environ.get('CAISSE_URL_ESSAI') or re.search(r"supabaseUrl:\s*'([^']+)'", config).group(1)
cle = os.environ.get('CAISSE_CLE_ESSAI') or re.search(r"supabaseKey:\s*'([^']+)'", config).group(1)
code = os.environ.get('CAISSE_CODE_CONTROLE', '').strip()
exp = os.environ.get('GMAIL_ADRESSE', '').strip()
mdp = os.environ.get('GMAIL_MOT_DE_PASSE', '').replace(' ', '')

MODES = {'especes': 'Espèces', 'cb': 'Carte bancaire', 'titre_resto': 'Titre-restaurant', 'cheque': 'Chèque', 'autre': 'Autre'}
MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']

if not code:
    print('Secret CAISSE_CODE_CONTROLE absent : sauvegarde par e-mail non faite.')
    sys.exit(0)


def rpc(nom, corps):
    req = urllib.request.Request(f'{url}/rest/v1/rpc/{nom}', data=json.dumps(corps).encode(), method='POST',
                                 headers={'apikey': cle, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        brut = r.read().decode()
        return json.loads(brut) if brut else None


def eur(x):
    return f"{float(x or 0):,.2f} €".replace(',', ' ').replace('.', ',')


def jour_long(iso):
    import datetime
    d = datetime.date.fromisoformat(iso)
    return f"{JOURS[d.weekday()]} {d.day} {MOIS[d.month - 1]} {d.year}"


def paris(ts):
    import datetime
    from zoneinfo import ZoneInfo
    try:
        return datetime.datetime.fromisoformat(str(ts).replace(' ', 'T')).astimezone(ZoneInfo('Europe/Paris'))
    except Exception:
        return None


def heure(ts):
    d = paris(ts)
    return d.strftime('%H:%M') if d else ''


def date_heure(ts):
    d = paris(ts)
    return d.strftime('%d/%m/%Y %H:%M:%S') if d else str(ts or '')


def csv_notes(tickets):
    f = io.StringIO()
    w = csv.writer(f, delimiter=';')
    w.writerow(['N°', 'Type', 'Date et heure', 'Table', 'Serveur', 'Couverts', 'Articles', 'Total TTC', 'Total HT', 'TVA',
                'Règlements', 'Ticket d\'origine (avoir)', 'Motif', 'Total perpétuel', 'Empreinte (hash)', 'Signature'])
    for t in tickets:
        articles = ' | '.join(f"{l.get('quantite', 1)} x {l.get('libelle') or l.get('nom', '')} ({l.get('montant_ttc', '')} €)" for l in t.get('lignes') or [])
        regl = ' | '.join(f"{MODES.get(r.get('mode'), r.get('mode'))} {r.get('montant')}" for r in t.get('reglements') or [])
        w.writerow([t['numero'], t['type'], date_heure(t['cree_le']), t.get('table_nom', ''), t.get('employe_nom', ''), t.get('couverts', 0), articles,
                    str(t['total_ttc']).replace('.', ','), str(t['total_ht']).replace('.', ','), str(t['total_tva']).replace('.', ','),
                    regl, t.get('ticket_origine') or '', t.get('motif', ''), str(t['cumul']).replace('.', ','), t['hash'], t['signature']])
    return '\ufeff' + f.getvalue()   # BOM : accents corrects dans Excel


LISEZMOI = """Copie de journée — Caisse du Bistrot
=====================================

Ce message est une COPIE DE SAUVEGARDE d'une journée de caisse clôturée (clôture Z).
Elle s'ajoute à la conservation dans la caisse (archives fiscales) et ne la remplace pas.

Pièces jointes
- journee-AAAA-MM-JJ.json : copie EXACTE de la journée, telle qu'enregistrée dans la caisse :
    ouvertures de caisse, toutes les notes (tickets et avoirs) avec leurs lignes, la TVA par taux, les règlements,
    le total perpétuel, le journal des événements de la journée et la clôture Z (totaux et total perpétuel).
    Chaque enregistrement porte son empreinte (hash SHA-256), l'empreinte du précédent (hash_precedent, chaînage)
    et sa signature (HMAC-SHA256 avec la clé secrète de l'établissement, gardée dans la caisse).
- journee-AAAA-MM-JJ-notes.csv : les mêmes notes en tableau (Excel, Google Sheets, LibreOffice), séparateur « ; ».
- LISEZMOI.txt : ce fichier.

Vérifier que la copie n'a pas été modifiée
- L'empreinte SHA-256 du fichier JSON est écrite dans le corps de l'e-mail et inscrite au journal sécurisé de la caisse
  (événement « sauvegarde_envoyee »). Sur un ordinateur :
    Mac / Linux : shasum -a 256 journee-AAAA-MM-JJ.json
    Windows     : certutil -hashfile journee-AAAA-MM-JJ.json SHA256
  Le résultat doit être identique.
- Le chaînage des notes et du journal se vérifie avec l'outil de vérification de l'espace gérant (Contrôle fiscal).

Rien dans cet e-mail ne vaut certification ni attestation de conformité.
"""


def envoyer(sujet, corps_html, pieces, dest):
    m = EmailMessage()
    m['Subject'], m['From'], m['To'] = sujet, exp, dest
    m.set_content('Copie de journée de la caisse : ouvre ce message en HTML. Les pièces jointes contiennent la copie complète.\n')
    m.add_alternative(corps_html, subtype='html')
    for nom, contenu, sous_type in pieces:
        m.add_attachment(contenu.encode('utf-8'), maintype='text' if sous_type in ('csv', 'plain') else 'application', subtype=sous_type, filename=nom)
    if os.environ.get('SMTP_ESSAI'):   # essai local : serveur SMTP de test
        with smtplib.SMTP('localhost', int(os.environ['SMTP_ESSAI']), timeout=30) as s:
            s.send_message(m)
    else:
        with smtplib.SMTP_SSL('smtp.gmail.com', 465, timeout=60) as s:
            s.login(exp, mdp)
            s.send_message(m)


try:
    liste = rpc('caisse_sauvegardes_a_faire', {'p_code': code})
except Exception:
    print('Base injoignable ou code refusé : sauvegarde non faite.')
    sys.exit(1)

a_faire = liste.get('a_faire') or []
if not a_faire:
    print('Aucune journée à envoyer.')
    sys.exit(0)
if not exp or not mdp:
    print('Secrets GMAIL_ADRESSE / GMAIL_MOT_DE_PASSE absents : sauvegarde en attente (visible dans l\'espace gérant).')
    sys.exit(0)

echecs = 0
for item in a_faire:
    c, dest = None, liste.get('destinataire') or ''
    try:
        c = rpc('caisse_sauvegarde_contenu', {'p_code': code, 'p_id': item['id']})
        dest = c.get('destinataire') or dest
        copie = c['copie']
        jour = copie['jour']
        brut = json.dumps(copie, ensure_ascii=False, indent=1)
        empreinte = hashlib.sha256(brut.encode('utf-8')).hexdigest()
        tickets = copie.get('tickets') or []
        tot = c.get('totaux') or {}
        e = lambda x: html.escape(str(x if x is not None else ''))
        tva = ''.join(f"<tr><td>{e(f"{float(t.get('taux') or 0):g}".replace('.', ','))} %</td><td>{eur(t.get('ht'))}</td><td>{eur(t.get('tva'))}</td><td>{eur(t.get('ttc'))}</td></tr>"
                      for t in tot.get('tva') or [])
        regl = ''.join(f"<tr><td>{e(MODES.get(k, k))}</td><td>{eur(v)}</td></tr>" for k, v in (tot.get('reglements') or {}).items())
        notes = ''.join(
            f"<tr style='{'color:#b00' if t['type'] == 'avoir' else ''}'><td>{t['numero']}</td><td>{heure(t['cree_le'])}</td>"
            f"<td>{e('Avoir' if t['type'] == 'avoir' else t.get('table_nom') or 'Comptoir')}</td><td>{e(t.get('employe_nom'))}</td><td style='text-align:right'>{eur(t['total_ttc'])}</td></tr>"
            for t in tickets)
        journal = ''.join(f"<li>{heure(x['cree_le'])} · {e(x['libelle'])}{' · ' + e(x['employe_nom']) if x.get('employe_nom') else ''}</li>"
                          for x in copie.get('journal') or [])
        et = copie.get('etablissement') or {}
        th = "style='text-align:left;padding:4px 10px;border-bottom:1px solid #ddd'"
        corps = f"""<div style="font-family:Arial,sans-serif;max-width:720px;color:#222">
<h2 style="margin-bottom:4px;color:#1f2a24">💾 Copie de la journée du {e(jour_long(jour))}</h2>
<p style="color:#555;margin-top:0">{e(et.get('enseigne'))} · {e(et.get('raison_sociale'))}{' · SIRET ' + e(et.get('siret')) if et.get('siret') else ''}<br>
Clôture Z n°{e(c.get('z_numero'))} du {e(date_heure(c.get('z_le')))} · copie générée le {e(date_heure(c.get('genere_le')))} · Caisse du Bistrot {e(version)}</p>
<p style="font-size:17px"><b>{eur(tot.get('total_ttc'))} TTC</b> · {e(tot.get('nb_ventes', 0))} note(s) · {e(tot.get('nb_avoirs', 0))} avoir(s) · {e(tot.get('couverts', 0))} couvert(s)</p>
<table cellpadding="5" style="border-collapse:collapse;margin:8px 0"><tr><th {th}>TVA</th><th {th}>HT</th><th {th}>TVA</th><th {th}>TTC</th></tr>{tva}</table>
<table cellpadding="5" style="border-collapse:collapse;margin:8px 0"><tr><th {th}>Règlement</th><th {th}>Montant</th></tr>{regl}</table>
<h3>Notes ({len(tickets)})</h3>
<table cellpadding="4" style="border-collapse:collapse;width:100%;font-size:14px"><tr><th {th}>N°</th><th {th}>Heure</th><th {th}>Table</th><th {th}>Serveur</th><th {th}>Total</th></tr>{notes}</table>
<h3>Journal des événements</h3><ul style="font-size:13px;color:#333">{journal or '<li>Aucun événement</li>'}</ul>
<p style="background:#f5efe4;padding:10px;border-radius:6px;font-size:13px"><b>Empreinte SHA-256 de la copie (pièce jointe JSON)</b> :<br><code>{empreinte}</code><br>
Elle est aussi inscrite au journal sécurisé de la caisse. Garde cet e-mail : c'est une sauvegarde en plus des archives de la caisse.</p>
<p style="color:#888;font-size:12px">Cette copie ne vaut ni certification ni attestation de conformité. Mode d'emploi : LISEZMOI.txt en pièce jointe.</p></div>"""
        envoyer(f"💾 Caisse — journée du {jour_long(jour)} — {eur(tot.get('total_ttc'))}", corps,
                [(f'journee-{jour}.json', brut, 'json'), (f'journee-{jour}-notes.csv', csv_notes(tickets), 'csv'), ('LISEZMOI.txt', LISEZMOI, 'plain')], dest)
        rpc('caisse_sauvegarde_resultat', {'p_code': code, 'p_id': item['id'], 'p_ok': True, 'p_destinataire': dest,
                                           'p_empreinte': empreinte, 'p_detail': 'Envoyé'})
        print('Une journée envoyée.')
    except Exception as ex:
        echecs += 1
        motif = 'Connexion Gmail refusée (adresse ou mot de passe d\'application)' if isinstance(ex, smtplib.SMTPAuthenticationError) \
            else 'Adresse de destination refusée' if isinstance(ex, smtplib.SMTPRecipientsRefused) else 'Envoi impossible pour l\'instant'
        try:
            rpc('caisse_sauvegarde_resultat', {'p_code': code, 'p_id': item['id'], 'p_ok': False, 'p_destinataire': dest,
                                               'p_empreinte': '', 'p_detail': motif})
        except Exception:
            pass
        print('Une journée non envoyée :', motif)

sys.exit(1 if echecs else 0)
