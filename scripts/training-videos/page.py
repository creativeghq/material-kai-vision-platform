"""page.py: writes the Training pages, their menu entries and the video on each guide page. Run after adding a video."""
import json, re
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'scripts/training-videos'
DOCS = ROOT / 'public/documentation'
MEDIA = 'https://bgbavxtjlbvgplozizxu.supabase.co/storage/v1/object/public/documentation/training/'
PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>'


def read(path):
    return json.loads(path.read_text(encoding='utf8'))


def clock(seconds):
    return f'{int(seconds) // 60}:{int(seconds) % 60:02d}'


def minutes(seconds):
    return f'{max(1, round(seconds / 60))} min'


def count(videos):
    return f'{len(videos)} video{"" if len(videos) == 1 else "s"}, {minutes(sum(v["seconds"] for v in videos))}'


def picture(video, step=1):
    return f'<img src="{MEDIA}{video["name"]}-{step}.jpg" alt="" loading="lazy" width="960" height="540">'


def player(video):
    return (f'<video controls preload="none" playsinline poster="{MEDIA}{video["name"]}.jpg" aria-label="{escape(video["greek"])}">'
            f'<source src="{MEDIA}{video["name"]}.mp4" type="video/mp4"></video>')


def video_card(video, tag='h2'):
    return (f'    <a class="tv-card" href="video-{video["name"]}.html">\n'
            f'      <span class="tv-shot">{picture(video)}<span class="tv-play">{PLAY}</span><span class="tv-time">{clock(video["seconds"])}</span></span>\n'
            f'      <{tag}>{escape(video["title"])}</{tag}>\n      <p class="tv-greek" lang="el">{escape(video["greek"])}</p>\n'
            f'      <p>{escape(video["about"])}</p>\n    </a>')


def write(file, title, about, crumbs, body, script=''):
    trail = ' / '.join(f'<a href="{href}">{escape(name)}</a>' for name, href in [('Docs', 'index.html'), *crumbs])
    (DOCS / file).write_text(f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)} | MaterialsHub Documentation</title>
<meta name="description" content="{escape(about)}">
<link rel="stylesheet" href="assets/style.css">
</head>
<body>
<main class="content wide">
  <div class="breadcrumb">{trail} / {escape(title)}</div>
{body}
</main>
<script src="assets/nav.js"></script>{script}
</body>
</html>
''', encoding='utf8', newline='\n')


def hub(groups):
    videos = [v for g in groups for v in g['videos']]
    cards = '\n'.join(
        f'    <a class="tv-card tv-group" href="training-{g["slug"]}.html">\n'
        f'      <span class="tv-shot">{picture(g["videos"][0])}</span>\n'
        f'      <h2>{escape(g["title"])}</h2>\n      <p>{escape(g["about"])}</p>\n'
        f'      <p class="tv-meta">{count(g["videos"])}</p>\n    </a>' for g in groups)
    first = videos[0]
    about = f'{len(videos)} short videos that each show one job from start to finish, spoken in Greek with Greek captions.'
    write('training.html', 'Training', about, [], f'''  <section class="tv-hero">
    <div>
      <h1>Training</h1>
      <p class="lead">{about}</p>
      <p><a class="tv-button" href="video-{first["name"]}.html">{PLAY}Start With the First Video</a></p>
    </div>
    <a class="tv-shot" href="video-{first["name"]}.html" aria-label="{escape(first["title"])}">{picture(first)}<span class="tv-play">{PLAY}</span><span class="tv-time">{clock(first["seconds"])}</span></a>
  </section>
  <div class="tv-grid">
{cards}
  </div>
  <p class="tv-note">The names, amounts and documents in the videos are samples.</p>''')


def category(group):
    cards = '\n'.join(video_card(v) for v in group['videos'])
    write(f'training-{group["slug"]}.html', group['title'], group['about'], [('Training', 'training.html')],
          f'  <h1>{escape(group["title"])}</h1>\n  <p class="lead">{escape(group["about"])}</p>\n'
          f'  <p class="tv-meta">{count(group["videos"])}</p>\n  <div class="tv-grid">\n{cards}\n  </div>')


def video_page(group, video):
    steps = '\n'.join(
        f'    <li><button type="button" data-at="{at}"><span class="tv-shot">{picture(video, i)}<span class="tv-time">{clock(at)}</span></span>'
        f'<span class="tv-say" lang="el"><b>{i}</b>{escape(say)}</span></button></li>'
        for i, (at, say) in enumerate(zip(video['starts'], video['says']), 1))
    at = group['videos'].index(video)
    others = (group['videos'][at + 1:] + group['videos'][:at])[:3]
    learn = ''.join(f'<li>{escape(point)}</li>' for point in video['learn'])
    write(f'video-{video["name"]}.html', video['title'], video['about'],
          [('Training', 'training.html'), (group['title'], f'training-{group["slug"]}.html')], f'''  <h1>{escape(video["title"])}</h1>
  <p class="lead">{escape(video["about"])}</p>
  <article class="tv-stage" id="{video["name"]}">
    {player(video)}
    <button type="button" class="tv-start" aria-label="Play the video">{PLAY}</button>
  </article>
  <div class="tv-under">
    <p class="tv-greek" lang="el">{escape(video["greek"])}</p>
    <p class="tv-meta">{clock(video["seconds"])}, spoken in Greek, Greek captions</p>
  </div>
  <div class="tv-info">
    <section><h2>What You Learn</h2><ul>{learn}</ul></section>
    <a class="tv-guide" href="{video["guide"]}.html"><span>Written guide</span><strong>{escape(video["guide_title"])}</strong><span>All the details, step by step, in English.</span></a>
  </div>
  <h2>Steps</h2>
  <p>Press a step to watch from that point.</p>
  <ol class="tv-steps">
{steps}
  </ol>
  <h2>More in {escape(group["title"])}</h2>
  <div class="tv-grid">
{chr(10).join(video_card(v, 'h3') for v in others)}
  </div>''', '\n<script src="assets/training.js"></script>')


def guides(videos):
    for page in DOCS.glob('*.html'):
        text = page.read_text(encoding='utf8')
        clean = re.sub(r'\n  <figure class="video">.*?</figure>', '', text, flags=re.S)
        blocks = ''.join(
            f'\n  <figure class="video">{player(v)}<figcaption><a href="video-{v["name"]}.html">{escape(v["title"])}</a>, in Greek. '
            f'<a href="training.html">All training videos</a></figcaption></figure>' for v in videos if f'{v["guide"]}.html' == page.name)
        if blocks:
            clean, n = re.subn(r'(<p class="lead">.*?</p>)', lambda m: m.group(1) + blocks, clean, count=1, flags=re.S)
            assert n == 1, f'{page.name} has no lead paragraph'
        if clean != text:
            page.write_text(clean, encoding='utf8', newline='\n')


def menu(groups):
    entry = {'file': 'training.html', 'title': 'Training', 'icon': '🎬', 'children': [
        {'file': f'training-{g["slug"]}.html', 'title': g['title'], 'children': [
            {'file': f'video-{v["name"]}.html', 'title': v['title']} for v in g['videos']]} for g in groups]}
    nav = DOCS / 'assets/nav.js'
    line = re.sub(r'"(file|title|icon|children)": ', r'\1: ', json.dumps(entry, ensure_ascii=False))
    text, n = re.subn(r'\{ ?file: "training\.html".*', lambda m: line + ',', nav.read_text(encoding='utf8'), count=1)
    assert n == 1, 'nav.js has no Training entry'
    nav.write_text(text, encoding='utf8', newline='\n')


def main():
    groups, times = read(HERE / 'catalog.json'), read(HERE / 'times.json')
    for group in groups:
        group['videos'] = [v for v in group['videos'] if v['name'] in times]
        for v in group['videos']:
            story = read(HERE / f'videos/{v["name"]}.json')
            heading = re.search(r'<h1[^>]*>(.*?)</h1>', (DOCS / f'{v["guide"]}.html').read_text(encoding='utf8'), re.S).group(1)
            v.update(times[v['name']], greek=story['title'], says=[s['say'] for s in story['scenes']],
                     guide_title=re.sub(r'<[^>]+>', '', heading).replace('&amp;', '&').strip())
            assert len(v['says']) == len(v['starts']), f'{v["name"]}: run times.py again'
    groups = [g for g in groups if g['videos']]
    videos = [v for g in groups for v in g['videos']]
    for old in [*DOCS.glob('training-*.html'), *DOCS.glob('video-*.html')]:
        old.unlink()
    hub(groups)
    for group in groups:
        category(group)
        for video in group['videos']:
            video_page(group, video)
    guides(videos)
    menu(groups)
    print(len(groups), 'categories,', len(videos), 'videos')


if __name__ == '__main__':
    main()
