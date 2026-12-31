import json,sys
from pathlib import Path
from multiprocessing import Pool
from PIL import Image,ImageDraw
B=Path('/var/tmp/training/rec')
def go(j):
    n,i,s=j
    show=s['kind']=='click'
    im=Image.open(B/n/s['shots'][0 if show else -1]).convert('RGB');W,H=im.size
    b=s.get('target') or s.get('focus')
    if b and b['w']*b['h']<.8:
        p=10;x,y,w,h=b['x']*W-p,b['y']*H-p,b['w']*W+2*p,b['h']*H+2*p
        x2,y2=min(W-5,x+w),min(H-5,y+h);x,y=max(5,x),max(5,y)
        ImageDraw.Draw(im).rounded_rectangle((x,y,x2,y2),18,outline=(96,70,47),width=9)
        z=1.5 if max(b['w'],b['h'])<.45 else 1
        if i>1 and z>1:
            cw,ch=W/z,H/z;cx=min(max((x+x2)/2-cw/2,0),W-cw);cy=min(max((y+y2)/2-ch/2,0),H-ch)
            im=im.crop((int(cx),int(cy),int(cx+cw),int(cy+ch)))
    o=B/n/f'{n}-{i}.jpg';im.resize((960,540),Image.LANCZOS).save(o,quality=84,optimize=True);return o.stat().st_size
J=[(d.name,i,s) for d in sorted(B.iterdir()) if (d/'video.json').exists() and (len(sys.argv)<2 or d.name in sys.argv[1:]) for i,s in enumerate(json.loads((d/'video.json').read_text())['scenes'],1)]
if __name__=='__main__':
    with Pool(3) as p: r=p.map(go,J)
    print(len(r),'stills',sum(r)//1024,'KB')
