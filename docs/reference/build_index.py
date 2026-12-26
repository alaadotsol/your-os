"""Build the standalone reader from this directory and the pinned Git tree."""

import html
import json
import re
import subprocess
from html import escape as esc
from pathlib import Path

HERE = Path(__file__).resolve().parent
SNAPSHOT = "8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7"
SOURCE = f"https://github.com/alaadotsol/your-os/blob/{SNAPSHOT}/"
CHAPTERS = {
    "README": "Start here",
    "00-reading-key": "00   Documentation key",
    "01-setup": "01   Setup & onboarding",
    "02-console": "02   Console & feedback",
    "03-automation": "03   Automation",
    "04-memory": "04   Memory",
    "05-integrations": "05   Integrations",
    "06-domains": "06   Finance & work",
    "07-security": "07   Security & recovery",
    "files": "Source files",
    "routes": "HTTP requests",
    "tables": "Storage",
    "commands": "Commands & tests",
    "configuration": "Configuration",
}

# Match the declaration styles used by the pinned snapshot.
SYMBOLS = {
    ".ts": r"^(?:export (?:default )?(?:async )?function|export (?:const|class))\s+(\w+)",
    ".go": r"^func (?:\([^)]+\) )?(\w+)\(",
    ".py": r"^(?:async )?def (\w+)\(",
    ".swift": r"^\s*(?:(?:final|private|fileprivate|public|static) )*(?:class|struct|enum|actor)\s+(\w+)",
    ".sh": r"^(\w+)\(\) \{",
}


def git(*args):
    return subprocess.check_output(
        ["git", *args], cwd=HERE.parents[1], encoding="utf-8"
    ).splitlines()


def symbols():
    for path in git("ls-tree", "-r", "--name-only", SNAPSHOT):
        suffix = Path(path).suffix
        pattern = SYMBOLS.get(".ts" if suffix == ".tsx" else suffix)
        if not pattern:
            continue
        for line, text in enumerate(git("show", f"{SNAPSHOT}:{path}"), 1):
            if match := re.search(pattern, text):
                yield ["Symbol", match[1], f"{path} · L{line}", f"{SOURCE}{path}#L{line}", ""]


# Render the small Markdown subset used in the guide. Escape source text
# and allow only chapter, search and GitHub links.
def inline(text):
    pat = '(\\[[^]]+?\\]\\([^)]+\\)|`[^`]+`|\\*\\*[^*]+\\*\\*|\\*[^*]+\\*)'

    def part(x):
        if x.startswith('[') and '](' in x and x.endswith(')'):
            (lab, u) = x[1:-1].split('](', 1)
            if u == 'index.html':
                return '<a href="#search">Search this guide</a>'
            if u.endswith('.md') and u[:-3] in CHAPTERS:
                return '<a href="#' + esc(u[:-3]) + '">' + inline(lab) + '</a>'
            if not u.startswith('https://github.com/alaadotsol/your-os/'):
                raise ValueError('Unknown guide link ' + u)
            return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + inline(lab) + '</a>'
        if x.startswith('`') and x.endswith('`'):
            return '<code>' + esc(x[1:-1]) + '</code>'
        if x.startswith('**') and x.endswith('**'):
            return '<strong>' + inline(x[2:-2]) + '</strong>'
        if x.startswith('*') and x.endswith('*'):
            return '<em>' + esc(x[1:-1]) + '</em>'
        return esc(x)
    return "".join(
        part(x) if i % 2 else esc(x)
        for i, x in enumerate(re.split(pat, text))
    )


def clean(x):
    return html.unescape(re.sub('<[^>]+>', '', inline(x)))


def render(doc, results):
    lines = (HERE / (doc + '.md')).read_text(encoding='utf-8').splitlines()
    if doc == 'README':
        for i, line in enumerate(lines):
            if '(index.html)' in line:
                lines[i] = (
                    '**[Search this guide](index.html)** by pressing `/`. '
                    'Try `ui_comments`, `calendar` or `runAgentIngest`. '
                    'Search runs locally. Source links open GitHub.'
                )
    if lines[0].startswith('[Reference index]'):
        lines = lines[2:]
    i = 0
    parts = []
    sec = CHAPTERS[doc]
    chapter = CHAPTERS[doc]

    def record(typ, title, sub='', body=''):
        key = doc + '--' + str(len(results))
        results.append([typ, title, sub or chapter, '#' + key, body])
        return key
    while i < len(lines):
        l = lines[i].strip()
        i += 1
        if not l:
            continue
        if l.startswith('```'):
            code = []
            while i < len(lines) and (not lines[i].startswith('```')):
                code.append(lines[i])
                i += 1
            i += 1
            parts.append('<pre>' + esc('\n'.join(code)) + '</pre>')
        elif l.startswith('#'):
            (h, t) = l.split(' ', 1)
            sec = clean(t)
            level = str(len(h))
            key = record('Guide', sec, chapter)
            parts.append(f'<h{level} id="{key}">{inline(t)}</h{level}>')
        elif l.startswith('|'):
            rows = [l]
            while i < len(lines) and lines[i].startswith('|'):
                rows.append(lines[i])
                i += 1
            parts.append('<div class="wrap"><table>')
            for (j, row) in enumerate(rows):
                if j == 1:
                    continue
                cells = [x.strip().replace('\\|', '|') for x in re.split('(?<!\\\\)\\|', row[1:-1])]
                tag = 'td' if j else 'th'
                key = ''
                if j:
                    labels = list(map(clean, cells))
                    typ = {'files': 'File', 'routes': 'HTTP', 'commands': 'Command', 'tables': 'Storage', 'configuration': 'Config'}.get(doc, 'Guide')
                    title = labels[0]
                    if typ == 'HTTP' and sec != 'Go bridge':
                        title += ' ' + labels[1]
                    sub = chapter + ' / ' + sec
                    if typ == 'File':
                        title = (sec + '/' if sec != 'Repository root' else '') + title
                        sub = labels[1]
                    if typ == 'Storage':
                        title = title.split(' · ')[0]
                    key = ' id="' + record(typ, title, sub, ' '.join(labels)) + '"'
                parts.append('<tr' + key + '>' + ''.join(('<' + tag + '>' + inline(cell) + '</' + tag + '>' for cell in cells)) + '</tr>')
            parts.append('</table></div>')
        elif re.match('^(- |\\d+\\. )', l):
            tag = 'ul' if l.startswith('- ') else 'ol'
            parts.append('<' + tag + '>')
            i -= 1
            while i < len(lines) and re.match('^(- |\\d+\\. )', lines[i]):
                body = lines[i].split(' ', 1)[1]
                title = clean(body)
                key = record('Command' if doc == 'commands' else 'Guide', title[:100], chapter + ' / ' + sec, title)
                parts.append('<li id="' + key + '">' + inline(body) + '</li>')
                i += 1
            parts.append('</' + tag + '>')
        else:
            key = record('Guide', clean(l)[:100], chapter + ' / ' + sec, clean(l))
            parts.append('<p id="' + key + '">' + inline(l) + '</p>')
    return '<article id="' + doc + '">' + '\n'.join(parts) + '</article>'


TEMPLATE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>YourOS · Implementation reference</title>
<style>
*{box-sizing:border-box}html{color-scheme:light dark;scroll-padding-top:24px;--bg:#fdfdfb;--fg:#192d31;--dim:#53686c;--link:#016761;--line:#d4dfdc;--card:#f0f5f2;--hit:#fff1b8}
@media(prefers-color-scheme:dark){html{--bg:#121a1c;--fg:#e5edeb;--dim:#a8bebb;--link:#7ddcca;--line:#334843;--card:#1d2a2d;--hit:#564823}}
body{margin:0 auto;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,sans-serif;display:grid;grid-template-columns:246px minmax(0,1fr);max-width:1440px}
aside{position:sticky;top:0;height:100vh;padding:30px 16px;overflow:auto;border-right:1px solid var(--line)}
header{padding:4px 10px 18px;line-height:1.4}header strong{font-size:23px;letter-spacing:-.6px}small,b{color:var(--dim);font-size:12px}b{display:block;text-transform:uppercase;letter-spacing:1.5px;margin:25px 9px 7px}
a{color:var(--link);text-underline-offset:3px;text-decoration-thickness:1px}a:hover{text-decoration-thickness:2px}nav a,header a{display:block;text-decoration:none;white-space:pre-wrap;border-radius:6px;padding:6px 9px;font-size:14px;color:var(--fg)}
header a{margin:21px -7px 0;border:1px solid var(--line);color:var(--link)}nav a[aria-current],nav a:hover,header a:hover{background:var(--card);color:var(--link)}
main{padding:clamp(24px,5vw,76px);min-width:0;max-width:1170px}
article,p,li{overflow-wrap:anywhere}p,ul,ol{max-width:80ch}li+li{margin-top:9px}h1,h2,h3{line-height:1.18;letter-spacing:-.029em;text-wrap:balance}h1{font-size:clamp(30px,3.5vw,47px);margin-top:0}h2{margin:2.2em 0 .75em;font-size:26px}h3{font-size:20px;margin-top:2em}
code,pre{background:var(--card);font: .89em/1.6 ui-monospace,monospace;border-radius:4px}code{padding:.08em .22em}pre{overflow:auto;padding:22px}
.wrap{overflow:auto;margin:1.6em 0}table{border-collapse:collapse;width:100%;font-size:14px;min-width:560px}
td,th{text-align:left;vertical-align:top;padding:12px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}th{color:var(--dim);background:var(--card);font-weight:600}td:first-child{min-width:125px}
#files td:first-child{min-width:215px}#routes td:nth-child(2){min-width:255px}#tables td:nth-child(2){min-width:265px}#configuration td:first-child{min-width:240px}
:target:not(article,section){background:var(--hit);outline:4px solid var(--hit)}:focus-visible{outline:2px solid var(--link);outline-offset:4px}
[hidden]{display:none!important}input,select,button{border:1px solid var(--line);border-radius:7px;background:var(--bg);padding:12px 15px;font:inherit;color:var(--fg)}
.controls{display:flex;flex-wrap:wrap;gap:10px}input{flex:1;min-width:190px}#hits a{display:block;text-decoration:none;padding:13px 6px;border-top:1px solid var(--line);overflow-wrap:anywhere}#hits small{display:block}#hits a:hover{background:var(--card)}button{margin-top:16px;cursor:pointer}#count{color:var(--dim);font-size:14px}
@media(max-width:800px){body{display:block}aside{position:static;height:auto;padding:12px 15px;border:0}nav{display:flex;overflow:auto}nav a{white-space:nowrap;flex-shrink:0}nav b,header br{display:none}header{padding:3px 8px 10px;display:flex;align-items:center;gap:12px}header a{margin:0 0 0 auto}main{padding:20px}}
</style></head><body><aside><header><strong>YourOS</strong><br><small>Reference · 8f402ad</small><a href="#search">Search guide &amp; code &nbsp; /</a></header>
<nav aria-label="Chapters">@@nav@@</nav></aside><main>
<section id="search" hidden><h1>Search the reference</h1><p>Find a topic, file, request, table, command, setting or symbol. Symbol links open the pinned source on GitHub. Everything else opens in this guide.</p>
<div class="controls"><input id="q" type="search" aria-label="Search the reference" autocomplete="off" placeholder="Try calendar, ui_comments or runAgentIngest"><select aria-label="Search scope" id="scope">@@categories@@</select></div>
<p id="count" aria-live="polite"></p><div id="hits"></div><button id="more" hidden>Show more</button></section>@@chapters@@
</main><script id="data" type="application/json">@@data@@</script>
<script>
const byId=id=>document.getElementById(id);
const items=JSON.parse(byId('data').textContent);
const field=byId('q'), scope=byId('scope'), hits=byId('hits');
let limit=40;
function matches(text,kind) {
 const terms=text.trim().toLowerCase().split(/\s+/).filter(Boolean);
 const result=[];
 for(const item of items) {
  if(kind!=='All'&&item[0]!==kind)continue;
  const title=item[1].toLowerCase(), hay=[title,item[2],item[4]].join(' ').toLowerCase();
  if(!terms.every(t=>hay.includes(t)))continue;
  const score=terms.reduce((v,t)=>v+(title===t?30:title.startsWith(t)?12:title.includes(t)?6:1),0);
  result.push({item,score})
 }
 return result.sort((a,b)=>b.score-a.score).map(r=>r.item)
}
function query(reset=true){
 if(reset)limit=40;
 const result=matches(field.value,scope.value);
 hits.replaceChildren();
 byId('count').textContent=result.length?'Showing '+Math.min(limit,result.length)+' of '+result.length+' results':'No matches. Try fewer words or another category.';
 for (const [kind,title,sub,target] of result.slice(0,limit)){
  const a=document.createElement('a'), h=document.createElement('small');
  a.href=target; a.textContent=title;
  if(kind==='Symbol'){a.target='_blank';a.rel='noopener noreferrer'}
  h.textContent=kind+'   ·   '+sub; a.append(h);hits.append(a)
 }
 byId('more').hidden=limit>=result.length
}
function selectPage(){
 const id=location.hash.slice(1), target=byId(id)||byId('README');
 const page=target.closest('article,section')||byId('README');
 for(const p of document.querySelectorAll('main>article,main>section'))p.hidden=p!==page;
 for(const a of document.querySelectorAll('aside a')) {
  if(a.hash==='#'+page.id)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')
 }
 document.title=page.querySelector('h1').textContent+' · YourOS';
 if(page.id==='search'){query(false);field.focus({preventScroll:true})}
 if(target!==page&&page.contains(target))target.scrollIntoView({block:'center'});else window.scrollTo(0,0)
}
field.addEventListener('input',()=>query());scope.addEventListener('change',()=>query());
byId('more').onclick=()=>{limit+=60;query(false)};
window.addEventListener('hashchange',selectPage);
window.addEventListener('keydown',e=>{if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.target!==field){e.preventDefault();location.hash='search';field.focus()}});
selectPage();
</script></body></html>
"""


def main():
    results = []
    pages = [render(doc, results) for doc in CHAPTERS]
    results.extend(symbols())
    nav = []
    for key, label in CHAPTERS.items():
        if key == "files":
            nav.append("<b>Source maps</b>")
        nav.append(f'<a href="#{key}">{esc(label)}</a>')
    scopes = ["All", "Guide", "File", "HTTP", "Storage", "Command", "Config", "Symbol"]
    categories = "".join(f"<option>{name}</option>" for name in scopes)
    # Keep JSON data out of the executable script and avoid closing tags in strings.
    data = ",\n".join(json.dumps(r, ensure_ascii=False) for r in results)
    fields = {
        "nav": "\n".join(nav),
        "chapters": "\n".join(pages),
        "categories": categories,
        "data": "[" + data.replace("<", "\\u003c") + "]",
    }
    page = re.sub(r"@@(\w+)@@", lambda m: fields[m[1]], TEMPLATE)
    (HERE / "index.html").write_text(page, encoding="utf-8")
    print(f"Indexed {len(results)} entries across {len(pages)} chapters and maps.")


if __name__ == "__main__":
    main()
