import * as acorn from "acorn"; import * as walk from "acorn-walk"; import fs from "fs";
const archivos = process.argv.slice(2);
const frag = new Map();
const add = (t, f) => {
  t = t.replace(/\s+/g, " ").trim();
  if (!t || !/[A-Za-zÁÉÍÓÚáéíóúñÑ]{2}/.test(t)) return;
  if (/^[#.][\w-]|^https?:|^[\w-]+\.(js|css|json|html|docx|pdf)$|^[a-z][a-zA-Z0-9_]*$|^[a-z-]+(\/[a-z-]+)?$|^\w+[=:]\S/.test(t) && !/[áéíóúñ]/.test(t)) return;
  if (!frag.has(t)) frag.set(t, f);
};
function trozos(s, f) {
  // atributos legibles
  for (const m of s.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"$]*)"/g)) add(m[1], f);
  // texto fuera de etiquetas
  const sinTags = s.replace(/<[^>]*>/g, "\u0000").replace(/<[^>]*$/, "\u0000").replace(/^[^<>]*"?\s*\/?>/, "\u0000");
  for (const p of sinTags.split("\u0000")) add(p, f);
}
for (const f of archivos) {
  const src = fs.readFileSync(f, "utf8");
  const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module", allowAwaitOutsideFunction: true });
  walk.full(ast, n => {
    if (n.type === "Literal" && typeof n.value === "string") trozos(n.value, f);
    if (n.type === "TemplateElement") trozos(n.value.cooked ?? n.value.raw, f);
  });
}
const html = fs.readFileSync("/home/claude/cvmatch_web/index.html", "utf8").replace(/<script[\s\S]*?<\/script>|<meta[^>]*>/g, "");
trozos(html.split("<body>")[1] || "", "index.html"); add("CV Match — encuentra empleo y adapta tu CV con IA", "index.html");
fs.writeFileSync("fragmentos.json", JSON.stringify([...frag].map(([t, f]) => ({ t, f })), null, 1));
console.log(frag.size, "fragmentos", [...frag.values()].reduce((a, f) => (a[f] = (a[f] || 0) + 1, a), {}));
