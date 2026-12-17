#!/usr/bin/env python3
"""Compila un PDF senza campi scrivendo sopra l'originale.
Uso: compila.py originale.pdf slot.json mappa.json dati.json out.pdf
mappa: {"slot": {"<id>": {"chiave": "...", "fmt": "testo|migliaia|resto|lettere|gg|mm|aaaa"}}}
dati: valori piatti. Cio' che manca resta vuoto. Segnala (non tronca) i testi che non entrano."""
import sys, json, io
from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth
from pypdf import PdfReader, PdfWriter
sys.path.insert(0,__file__.rsplit("/",1)[0]); from lettere import lettere
def valore(spec,d):
    v=d.get(spec["chiave"])
    if v in (None,""): return ""
    f=spec.get("fmt","testo")
    if f=="testo": return str(v)
    if f in("migliaia","resto"):
        n=int(v)
        if f=="migliaia": return str(n//1000)
        return "%03d"%(n%1000)
    if f=="lettere": return lettere(int(v))
    if f=="cifre": return "{:,}".format(int(v)).replace(",",".")+",00"
    g,m,a=str(v).split("-")[::-1] if "-" in str(v) else (None,)*3
    return {"gg":g,"mm":m,"aaaa":a}[f]
def main(orig,slotf,mapf,dataf,out):
    slots={s["id"]:s for s in json.load(open(slotf))}
    mappa=json.load(open(mapf))["slot"]; dati=json.load(open(dataf))
    r=PdfReader(orig); w=PdfWriter(); avvisi=[]
    for pi,pg in enumerate(r.pages):
        buf=io.BytesIO(); c=canvas.Canvas(buf,pagesize=(float(pg.mediabox.width),float(pg.mediabox.height)))
        for sid,spec in mappa.items():
            s=slots[int(sid)]
            if s["pagina"]!=pi: continue
            t=valore(spec,dati)
            if not t: continue
            fs=10; larg=s["x1"]-s["x0"]
            while fs>6 and stringWidth(t,"Helvetica",fs)>larg: fs-=.5
            if stringWidth(t,"Helvetica",fs)>larg+1 and not spec.get("libero"): avvisi.append(f"slot {sid} '{t}' non entra ({larg:.0f}pt)")
            c.setFont("Helvetica",fs); c.drawString(s["x0"]+1,s["base"]+1.5,t)
        c.save(); buf.seek(0); pg.merge_page(PdfReader(buf).pages[0]); w.add_page(pg)
    w.write(out)
    for a in avvisi: print("AVVISO",a)
    print("ok",out)
if __name__=="__main__": main(*sys.argv[1:6])
