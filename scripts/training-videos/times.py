import json,subprocess,sys
from pathlib import Path
sys.path.insert(0,'/var/tmp/training')
import compose as c
out={}
for d in sorted(Path('/var/tmp/training/rec').iterdir()):
    if not (d/'video.json').exists(): continue
    at=c.INTRO; st=[]
    for s in json.loads((d/'video.json').read_text())['scenes']:
        w,_=c.speak(s['say']); st.append(round(at,1)); at+=len(w)/c.RATE+c.GAP+(0.9 if s['kind']!='show' else 0)
    out[d.name]={'seconds':round(at+c.OUTRO),'starts':st}
print(json.dumps(out))
