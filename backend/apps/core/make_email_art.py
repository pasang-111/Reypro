from PIL import Image, ImageDraw
from pathlib import Path
OUT=Path(__file__).parent/"email_assets"
OUT.mkdir(exist_ok=True)
S=2; W,H=1200,460
BG=(20,23,29); GOLD=(201,170,110); DIM=(74,68,56); GLOW=(240,208,140)
for n,name in enumerate(["design","selections","approvals","build"]):
    im=Image.new("RGB",(W*S,H*S),BG); d=ImageDraw.Draw(im)
    def L(*p,c=GOLD,w=2): d.line([(x*S,y*S) for x,y in p],fill=c,width=w*S,joint="curve")
    def R(a,b,c,e,fill=None,o=GOLD,w=2): d.rectangle([a*S,b*S,c*S,e*S],fill=fill,outline=o,width=w*S)
    if n==0:
        for x in range(0,W,40): L((x,0),(x,H),c=(31,35,43),w=1)
        for y in range(0,H,40): L((0,y),(W,y),c=(31,35,43),w=1)
    L((80,390),(1120,390),c=DIM)
    lit=GLOW if n==3 else None
    # two-volume modern home
    R(250,240,640,390); R(560,150,930,390); L((225,240),(640,240),w=6); L((540,150),(955,150),w=6)
    for x in (285,375,465): R(x,275,x+70,390,fill=lit)
    for x in (600,710): R(x,185,x+90,265,fill=lit)
    R(840,290,895,390,fill=lit)
    if n==0:
        for x in (250,560,930): L((x,405),(x,425),c=DIM)
        L((250,415),(930,415),c=DIM)
    if n==1:
        for i,c in enumerate([(226,214,190),(168,142,104),(108,112,104),(66,62,58)]):
            R(975+i*14,190+i*44,1085+i*14,224+i*44,fill=c)
        for x in range(575,925,14): L((x,300),(x,375),c=DIM)
        R(600,300,720,375,fill=BG,o=BG)
    if n==2:
        d.ellipse([950*S,110*S,1070*S,230*S],outline=GOLD,width=3*S)
        d.ellipse([963*S,123*S,1057*S,217*S],outline=DIM,width=2*S)
        L((985,172),(1003,190),(1037,150),w=6)
    if n==3:
        for x,r in ((160,46),(1030,60)):
            L((x,390),(x,390-r)); d.ellipse([(x-r)*S,(390-2.4*r)*S,(x+r)*S,(390-.6*r)*S],outline=GOLD,width=2*S)
        d.ellipse([1040*S,60*S,1090*S,110*S],fill=GLOW)
    im.resize((W,H),Image.LANCZOS).quantize(64).save(OUT/f"{name}.png",optimize=True)
print("Created 4 images in", OUT)
