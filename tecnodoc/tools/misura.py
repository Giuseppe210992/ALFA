#!/usr/bin/env python3
"""Misura gli spazi da compilare di un PDF senza campi.
Uso: misura.py in.pdf out.json [anteprima.pdf]
Uno 'slot' e' una riga di sottolineature/puntini; etichetta = testo che lo precede sulla stessa riga."""
import re, subprocess, sys, json, html
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter
import io
src, out = sys.argv[1], sys.argv[2]
xml = subprocess.run(["pdftotext","-bbox",src,"-"],capture_output=True,text=True).stdout
pages = re.split(r'<page ', xml)[1:]
slots=[]
for pi,p in enumerate(pages):
    h=float(re.search(r'height="([\d.]+)"',p).group(1))
    words=[(float(a),float(b),float(c),float(d),html.unescape(t)) for a,b,c,d,t in
      re.findall(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>',p)]
    for i,(x0,y0,x1,y1,t) in enumerate(words):
        if "_" not in t and not re.fullmatch(r'[.…]{4,}[;,.)]*',t): continue
        lab=[w[4] for w in words[max(0,i-4):i] if abs(w[3]-y1)<4]
        # ogni sequenza di '_' (o puntini) dentro la parola e' uno slot; x per proporzione dei caratteri
        for m in re.finditer(r'_{2,}|[.…]{4,}',t):
            a=x0+(x1-x0)*m.start()/len(t); b=x0+(x1-x0)*m.end()/len(t)
            slots.append(dict(id=len(slots),pagina=pi,x0=round(a,1),x1=round(b,1),
              base=round(h-y1+1.5,1),label=" ".join(lab)[-40:],testo=t[:14]))
json.dump(slots,open(out,"w"),ensure_ascii=False,indent=0)
print(len(slots),"slot")
if len(sys.argv)>3:
    r=PdfReader(src); w=PdfWriter()
    for pi,pg in enumerate(r.pages):
        buf=io.BytesIO(); c=canvas.Canvas(buf,pagesize=(float(pg.mediabox.width),float(pg.mediabox.height)))
        c.setFillColorRGB(.8,0,0); c.setFont("Helvetica",6)
        for s in slots:
            if s["pagina"]==pi: c.drawString(s["x0"]+1,s["base"],str(s["id"]))
        c.save(); buf.seek(0); pg.merge_page(PdfReader(buf).pages[0]); w.add_page(pg)
    w.write(sys.argv[3])
