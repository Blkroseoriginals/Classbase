"""Build CTE standards for the CFA form from Common Standards Project exports.

Input: a folder of standard_sets/<id>.json files from
https://api.commonstandardsproject.com/api/v1/standard_sets/<id>, plus keep.json
({state: [set summaries]}). Output, per state:
  public/standards/<slug>/cte.json        {state, subject, classes:[[name, cluster, grades, file, count]]}
  public/standards/<slug>/cte/<file>.json {state, subject, frameworks, groups, items:[[code,text,grades,group,isSub]]}
and a "cte" count in public/standards/index.json.
Optional 4th argument: ca_pathways.json ({pdf name: {letter: pathway}}), read from
the CDE sector PDFs, which splits each California sector into its pathways
(anchor standards plus that pathway's standards).
Usage: python3 scripts/build-cte.py <sets-dir> <keep.json> public/standards [ca_pathways.json]
"""
import json, os, re, sys, html, hashlib

sets_dir, keep_path, out_dir = sys.argv[1:4]
ca_paths = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}
keep = json.load(open(keep_path))
index_path = os.path.join(out_dir, 'index.json')
index = json.load(open(index_path))

GRADE_SUFFIX = re.compile(r'\s*[:,-]?\s*\(?(Grades?|Gr\.?)\s*[\dK][\dK ,\-–&and]*\)?\s*$', re.I)
YEAR = re.compile(r'\s*\((19|20)\d\d\)')
TAG = re.compile(r'<[^>]*>?')

def clean(s):
    s = html.unescape(TAG.sub(' ', s or '')).replace('\ufb01', 'fi').replace('\ufb02', 'fl')
    return re.sub(r'\s+', ' ', s).strip()

def grades_of(levels):
    out = []
    for g in levels or []:
        g = g.lstrip('0') or '0'
        if g == 'K' or g == '0': g = 'K'
        if g in ('K',) or (g.isdigit() and 1 <= int(g) <= 12):
            out.append(g)
    order = ['K'] + [str(i) for i in range(1, 13)]
    return [g for g in order if g in set(out)]

def build_items(std):
    nodes = sorted(std.values(), key=lambda n: n.get('position', 0))
    parents = {a for n in nodes for a in (n.get('ancestorIds') or [])[:1]}
    byid = {n['id']: n for n in nodes}
    groups, gidx, items, seen = [], {}, [], set()
    for n in nodes:
        if n['id'] in parents:
            continue  # headings become group labels
        text = clean(n.get('description'))
        if not text:
            continue
        code = clean(n.get('statementNotation') or n.get('listId') or '')[:24]
        anc = n.get('ancestorIds') or []
        label = ''
        if anc:
            p = byid.get(anc[0])
            if p:
                pd = clean(p.get('description'))
                pc = clean(p.get('statementNotation') or '')
                label = (pc + ' ' if pc and not pd.startswith(pc) else '') + pd
                if len(label) > 160: label = label[:157].rstrip() + '…'
                if len(anc) > 1:
                    top = byid.get(anc[-1]) if len(anc) > 2 else None
                    if top:
                        td = clean(top.get('description'))
                        if td and len(td) <= 70 and td not in label:
                            label = td + ' · ' + label
        key = (code, text)
        if key in seen:
            continue
        seen.add(key)
        if label not in gidx:
            gidx[label] = len(groups); groups.append(label)
        items.append([code, text, '', gidx[label], 1 if len(anc) > 2 and n.get('depth', 0) > 3 else 0])
    return groups, items

def slugify(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')[:60]

total = 0
for state, sets in keep.items():
    if not sets:
        continue
    ix_state = 'Washington, D.C.' if state == 'District of Columbia' else state
    if ix_state not in index:
        print('skip, not in index:', state); continue
    slug = index[ix_state]['slug']
    merged = {}
    for s in sets:
        path = os.path.join(sets_dir, s['id'] + '.json')
        if not os.path.exists(path):
            continue
        d = json.load(open(path))['data']
        title = clean(d['title'])
        name = GRADE_SUFFIX.sub('', title).strip(' :-') or title
        name = YEAR.sub('', name).strip() or name
        subj = clean(d.get('subject'))
        cluster = ''
        if ':' in name and len(name.split(':')[0]) <= 60:
            cluster, name = [x.strip() for x in name.split(':', 1)]
        if not cluster:
            m = re.match(r'(CTE|CTAE)\s*[:\-]\s*(.+)', subj)
            cluster = YEAR.sub('', m.group(2)) if m else ''
        cluster = re.sub(r'\s*\((19|20)\d\d\s*[-–]\s*\)', '', cluster).strip()
        if not cluster:
            cluster = 'Career Technical Education'
        if re.fullmatch(r'(?i)cte|career[- ]technical|career and technical education', cluster):
            cluster = 'Career Technical Education'
        key = (cluster.lower(), name.lower())
        groups, items = build_items(d.get('standards') or {})
        if not items:
            continue
        g = grades_of(d.get('educationLevels'))
        doc = clean((d.get('document') or {}).get('title')) or subj
        lic = (d.get('license') or {}).get('title') or ''
        if key in merged:
            m = merged[key]
            m['grades'] = sorted(set(m['grades']) | set(g), key=lambda x: -1 if x == 'K' else int(x))
            have = {(i[0], i[1]) for i in m['items']}
            for it in items:
                if (it[0], it[1]) not in have:
                    lbl = groups[it[3]]
                    if lbl not in m['groups']: m['groups'].append(lbl)
                    m['items'].append([it[0], it[1], '', m['groups'].index(lbl), it[4]])
            continue
        src = os.path.basename((d.get('document') or {}).get('sourceURL') or '').replace('.pdf', '')
        if state == 'California' and src in ca_paths:
            # One class per pathway: the sector's anchor standards plus that pathway's lettered standards.
            for letter, pw in ca_paths[src].items():
                keep_items, gl = [], []
                for it in items:
                    lbl = groups[it[3]]
                    is_path = lbl.startswith('Pathway Standards')
                    if is_path and not it[0].startswith(letter):
                        continue
                    lbl2 = lbl.replace('Pathway Standards · ', pw + ' · ') if is_path else 'Anchor · ' + lbl
                    if lbl2 not in gl: gl.append(lbl2)
                    keep_items.append([it[0], it[1], '', gl.index(lbl2), it[4]])
                merged[(name.lower(), pw.lower())] = dict(name=pw, cluster=name, grades=g, groups=gl, items=keep_items, doc=doc, lic=lic)
            continue
        merged[key] = dict(name=name, cluster=cluster, grades=g, groups=groups, items=items, doc=doc, lic=lic)
    if not merged:
        continue
    os.makedirs(os.path.join(out_dir, slug, 'cte'), exist_ok=True)
    classes = []
    for (cl, nm), m in sorted(merged.items()):
        f = slugify(m['name']) + '-' + hashlib.md5((cl + '|' + nm).encode()).hexdigest()[:6]
        json.dump({'state': ix_state, 'subject': 'cte', 'class': m['name'], 'cluster': m['cluster'],
                   'frameworks': [m['doc']], 'license': m['lic'], 'groups': m['groups'], 'items': m['items']},
                  open(os.path.join(out_dir, slug, 'cte', f + '.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
        classes.append([m['name'], m['cluster'], ','.join(m['grades']), f, len(m['items'])])
    json.dump({'state': ix_state, 'subject': 'cte', 'classes': classes},
              open(os.path.join(out_dir, slug, 'cte.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    index[ix_state]['subjects']['cte'] = len(classes)
    total += len(classes)
    print(ix_state, len(classes))
json.dump(index, open(index_path, 'w'), ensure_ascii=False, separators=(',', ':'))
print('classes', total)
