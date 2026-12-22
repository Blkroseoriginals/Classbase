# Builds public/standards/ from the Learning Commons Knowledge Graph exports (CC BY 4.0).
# Download nodes.jsonl and relationships.jsonl from
#   https://cdn.learningcommons.org/knowledge-graph/v1.18.0/exports/
# into /tmp/kg/ (relationships.jsonl saved as rel.jsonl), run this, then copy /tmp/kgout/ to public/standards/.
import json,collections,re,os
nodes={};fws={}
for ln in open('/tmp/kg/nodes.jsonl'):
    if '"StandardsFramework' not in ln: continue
    o=json.loads(ln);p=o['properties']
    if 'StandardsFramework' in o['labels']: fws[o['identifier']]=p
    else: nodes[o['identifier']]={'t':(p.get('description') or '').strip(),'c':(p.get('statementCode') or '').strip(),'n':p.get('normalizedStatementType'),'g':json.loads(p.get('gradeLevel') or '[]'),'pos':p.get('position') or '0','st':p.get('statementType') or ''}
kids=collections.defaultdict(list)
for ln in open('/tmp/kg/rel.jsonl'):
    if '"hasChild"' not in ln[:200]: continue
    o=json.loads(ln)
    if o['label']!='hasChild': continue
    kids[o['source_identifier']].append(o['target_identifier'])
SUB={'Mathematics':'math','English Language Arts':'ela','Science':'science','Social Studies':'social-studies'}
cur=collections.defaultdict(list)
for k,p in fws.items():
    if p.get('isCurrent')=='true' and p.get('academicSubject') in SUB: cur[(p['jurisdiction'],p['academicSubject'])].append((k,p))
index={};total=0
def posk(i):
    try: return float(nodes[i]['pos'])
    except: return 0
for (state,subj),lst in sorted(cur.items()):
    groups=[];gix={};items=[];seen=set()
    names=[]
    for fid,fp in lst:
        names.append(fp.get('name'))
        def walk(n,gpath,depth):
            for ch in sorted(kids.get(n,[]),key=posk):
                if ch in seen or ch not in nodes: continue
                seen.add(ch);x=nodes[ch]
                if x['n']=='Standard' and x['t']:
                    g=' › '.join(gpath[-2:])[:140] if gpath else ''
                    if g not in gix: gix[g]=len(groups);groups.append(g)
                    items.append([x['c'],re.sub(r'\s+',' ',x['t'])[:900],','.join(x['g']),gix[g],1 if depth else 0])
                    walk(ch,gpath,depth+1)
                else:
                    nm=re.sub(r'\s+',' ',x['t'])[:90]
                    walk(ch,gpath+([nm] if nm and x['n']=='Standard Grouping' else []),depth)
        walk(fid,[],0)
    if not items: continue
    slug=re.sub(r'[^a-z0-9]+','-',state.lower()).strip('-')
    os.makedirs(f'/tmp/kgout/{slug}',exist_ok=True)
    out={'state':state,'subject':subj,'frameworks':names,'groups':groups,'items':items}
    json.dump(out,open(f'/tmp/kgout/{slug}/{SUB[subj]}.json','w'),ensure_ascii=False,separators=(',',':'))
    index.setdefault(state,{'slug':slug,'subjects':{}})['subjects'][SUB[subj]]=len(items);total+=len(items)
json.dump(index,open('/tmp/kgout/index.json','w'),ensure_ascii=False,separators=(',',':'),sort_keys=True)
print(len(index),'states',total,'items')
