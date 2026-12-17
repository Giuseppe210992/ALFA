"""Numeri in lettere (italiano) per gli importi dei moduli."""
U="zero uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove".split()
D="_ _ venti trenta quaranta cinquanta sessanta settanta ottanta novanta".split()
def _centinaia(n):
    s=""; c,r=divmod(n,100)
    if c: s+=("cento" if c==1 else U[c]+"cento")
    if r<20: 
        if r: s+=U[r]
    else:
        d,u=divmod(r,10); t=D[d]
        if u in(1,8): t=t[:-1]
        s+=t+(U[u] if u else "")
    return s
def lettere(n):
    if n==0: return "zero"
    mi,r=divmod(n,1000000); m,c=divmod(r,1000); s=""
    if mi: s+="unmilione" if mi==1 else _centinaia(mi)+"milioni"
    if m: s+="mille" if m==1 else _centinaia(m)+"mila"
    if c: s+=_centinaia(c)
    return s
