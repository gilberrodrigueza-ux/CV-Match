# Genera js/textos.js a partir de sel.json (textos en español), tr1/tr2.txt (inglés<TAB>portugués, en el mismo orden) y extras.json.
# Para agregar textos: extraer.mjs lista los fragmentos; agrega los nuevos a extras.json con su traducción.
import json, os
aqui = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(aqui, "sel.json"), encoding="utf-8"))
L = []
for f in ("tr1.txt", "tr2.txt"):
    L += [l for l in open(os.path.join(aqui, f), encoding="utf-8").read().split("\n") if l]
assert len(S) == len(L), (len(S), len(L))
d = {}
for es, l in zip(S, L):
    en, pt = l.split("\t")
    if en != "-": d[es] = [en, pt]
for k, v in json.load(open(os.path.join(aqui, "extras.json"), encoding="utf-8")).items(): d.setdefault(k, v)
destino = os.path.join(aqui, "..", "..", "js", "textos.js")
open(destino, "w", encoding="utf-8").write("// Textos de la interfaz en inglés y portugués (clave: el texto en español). Generado por herramientas/i18n/generar.py.\nexport const TEXTOS = " + json.dumps(d, ensure_ascii=False, indent=0) + ";\n")
print(len(d), "textos")
