"""Pone ?v=VERSION en los enlaces a JS y CSS para que los navegadores no usen copias viejas tras publicar.
Uso: python herramientas/versionar.py   (desde la raíz del sitio)"""
import re, time, pathlib
v = time.strftime("%Y%m%d%H%M")
raiz = pathlib.Path(__file__).resolve().parent.parent
patron = re.compile(r'((?:src|href)="(?:js|css)/[\w.-]+\.(?:js|css))(?:\?v=\d+)?(")|(from "\./[\w.-]+\.js)(?:\?v=\d+)?(")|(@import url\("[\w.-]+\.css)(?:\?v=\d+)?("\))')
def sustituir(m):
    for a, b in ((1, 2), (3, 4), (5, 6)):
        if m.group(a): return f"{m.group(a)}?v={v}{m.group(b)}"
for f in [raiz / "index.html", *sorted((raiz / "js").glob("*.js")), *sorted((raiz / "css").glob("*.css"))]:
    t = f.read_text(encoding="utf-8")
    n = patron.sub(sustituir, t)
    if n != t: f.write_text(n, encoding="utf-8")
print("versión", v)
