"""page.py: writes public/documentation/training.html and puts each video on its guide page. Run after adding a video."""
import html, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / 'public/documentation'
MEDIA = 'https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/documentation/training/'
SECTIONS = [
    ('First Steps', [('first-steps', 'Find your way around', 'getting-started'), ('invite-team', 'Invite a teammate', 'roles-and-access')]),
    ('Customers & Sales', [('add-customer', 'Add a customer', 'crm-companies'), ('pipeline', 'Follow a sale in the pipeline', 'crm-deals'),
        ('moodboard', 'Make a moodboard for a customer', 'moodboards-board'), ('create-quote', 'Create a quote', 'quotes-build'),
        ('send-quote', 'Send a quote and record the answer', 'quotes'), ('create-order', 'Create an order', 'finance-doc-orders')]),
    ('Invoicing & Money', [('create-invoice', 'Issue an invoice', 'finance-doc-invoices'), ('mydata', 'Send an invoice to myDATA', 'finance-einvoicing'),
        ('credit-note', 'Correct an invoice with a credit note', 'finance-doc-credit-notes'), ('receivables', 'See who owes you', 'finance-rp-receivables'),
        ('payables', 'See what you owe suppliers', 'finance-rp-payables'), ('bank-feed', 'Match your bank movements', 'banking-reconciliation'),
        ('vat-return', 'Check your VAT before filing', 'finance-op-vat-return')]),
    ('Projects', [('new-project', 'Start a project', 'projects'), ('project-tasks', 'Plan the tasks of a project', 'projects-tasks')]),
    ('Warehouse & Till', [('warehouse', 'Read the warehouse at a glance', 'stock'), ('point-of-sale', 'Sell at the till', 'pos')]),
    ('Staff & Website', [('time-off', 'Handle time off', 'hr-timeoff'), ('website', 'See how your website is doing', 'seo-websites')]),
]


def player(name, greek):
    return (f'<video controls preload="none" playsinline poster="{MEDIA}{name}.jpg" aria-label="{html.escape(greek)}">'
            f'<source src="{MEDIA}{name}.mp4" type="video/mp4"></video>')


def main():
    body = []
    for title, videos in SECTIONS:
        body.append(f'  <h2>{html.escape(title)}</h2>\n  <div class="videos">')
        for name, english, guide in videos:
            story = json.loads((ROOT / f'scripts/training-videos/videos/{name}.json').read_text(encoding='utf8'))
            greek = story['title']
            spoken = html.escape(' '.join(s['say'] for s in story['scenes']))
            page = DOCS / f'{guide}.html'
            body.append(f'    <article class="video" id="{name}">\n      {player(name, greek)}\n      <h3>{html.escape(english)}</h3>\n'
                        f'      <p lang="el">{html.escape(greek)}</p>\n      <p><a href="{guide}.html">Read the guide</a></p>\n'
                        f'      <details><summary>Text of the video</summary><p lang="el">{spoken}</p></details>\n    </article>')
            text = re.sub(r'\n  <figure class="video">.*?</figure>', '', page.read_text(encoding='utf8'), flags=re.S)
            block = f'\n  <figure class="video">{player(name, greek)}<figcaption>{html.escape(english)}, in Greek. <a href="training.html">All training videos</a></figcaption></figure>'
            text, n = re.subn(r'(<p class="lead">.*?</p>)', lambda m: m.group(1) + block, text, count=1, flags=re.S)
            assert n == 1, f'{guide}.html has no lead paragraph'
            page.write_text(text, encoding='utf8', newline='\n')
        body.append('  </div>')
    count = sum(len(v) for _, v in SECTIONS)
    (DOCS / 'training.html').write_text(f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Training | MaterialsHub Documentation</title>
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<main class="content">
  <div class="breadcrumb"><a href="index.html">Docs</a> / Training</div>
  <h1>Training</h1>
  <p class="lead">{count} short videos, spoken in Greek with Greek captions. Each one shows a single job from start to finish, in about a minute or less.</p>
  <div class="callout tip"><p><strong>New here?</strong> Start with the two videos in First Steps, then open the section that matches your work. The names, amounts and documents in the videos are samples.</p></div>
{chr(10).join(body)}
</main>
<script src="assets/nav.js"></script>
</body>
</html>
''', encoding='utf8', newline='\n')
    print(count, 'videos')


if __name__ == '__main__':
    main()
