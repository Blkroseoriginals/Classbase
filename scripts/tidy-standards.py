# Cleans math markup (LaTeX, markdown, HTML) out of the standards text in public/standards/.
# Run after scripts/build-standards.py: python3 scripts/tidy-standards.py public/standards
import json,re,glob,sys,html
def tidy(t):
    t=html.unescape(re.sub(r'<[^>]*$','',re.sub(r'<[^>]+>',' ',t))).replace('\xa0',' ')
    t=re.sub(r'\\(left|right)(?![a-zA-Z])','',t)
    t=re.sub(r'\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}',r'(\1)/(\2)',t)
    t=re.sub(r'\(([A-Za-z0-9.]+)\)/\(([A-Za-z0-9.]+)\)',r'\1/\2',t)
    for a,b in [(r'\theta','θ'),(r'\cap','∩'),(r'\cup','∪'),(r'\alpha','α'),(r'\beta','β'),(r'\Delta','Δ'),(r'\infty','∞'),(r'\approx','≈'),(r'\times','×'),(r'\div','÷'),(r'\leq','≤'),(r'\geq','≥'),(r'\le','≤'),(r'\ge','≥'),(r'\cdot','·'),(r'\pi','π'),(r'\sqrt','√'),(r'\pm','±'),(r'\neq','≠'),(r'\ne','≠'),(r'\degree','°'),(r'\circ','°'),(r'\%','%'),(r'\$','＄')]:
        t=re.sub(re.escape(a)+r'(?![a-zA-Z])',lambda m:b,t)
    t=re.sub(r'\\([a-zA-Z]+)',r'\1',t)
    t=re.sub(r'\$([^$]{0,80})\$',r'\1',t)
    t=t.replace('\\(','').replace('\\)','')
    t=re.sub(r'\*\*|(?<=\s)\*|\*(?=\s|$|[.,;:])|^\*','',t)
    t=t.replace('＄','$')
    return re.sub(r'\s+',' ',t).strip()
root=sys.argv[1]
n=0
for f in glob.glob(root+'/*/*.json'):
    d=json.load(open(f))
    for it in d['items']:
        new=tidy(it[1])
        if new!=it[1]: n+=1
        it[1]=new
    d['groups']=[tidy(g) for g in d['groups']]
    json.dump(d,open(f,'w'),ensure_ascii=False,separators=(',',':'))
print('changed',n)
