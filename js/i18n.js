// Idioma de la interfaz: español (original), inglés y portugués.
// La app se escribe en español; al mostrarse, cada texto se traduce con el diccionario de textos.js
// (textos completos y, dentro de frases armadas con datos, los trozos conocidos). El contenido del usuario
// (CV, ofertas, textos que escribe) no se toca: el CV siempre va en el idioma de la oferta.

import { TEXTOS } from "./textos.js?v=202612111730";

export const IDIOMAS = { es: "Español", en: "English", pt: "Português" };
const K = "cvm.idioma";

function detectar() {
  try { const g = localStorage.getItem(K); if (IDIOMAS[g]) return g; } catch { /* sigue */ }
  const n = (navigator.language || "es").slice(0, 2).toLowerCase();
  return IDIOMAS[n] ? n : "es";
}
export const idioma = detectar();
const col = idioma === "en" ? 0 : idioma === "pt" ? 1 : -1;

export function cambiarIdioma(nuevo) {
  if (!IDIOMAS[nuevo]) return;
  try { localStorage.setItem(K, nuevo); } catch { /* sigue */ }
  location.reload();
}

/** Locale para fechas y números. */
export const locale = idioma === "en" ? "en-US" : idioma === "pt" ? "pt-BR" : "es";

// ---------------------------------------------------------------- traducción de textos
const normal = s => s.replace(/\s+/g, " ").trim();
const tieneLetraIni = s => /^[\p{L}\p{N}]/u.test(s), tieneLetraFin = s => /[\p{L}\p{N}]$/u.test(s);
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let exacto = null, trozos = null, mapaTrozos = null;
function preparar() {
  if (exacto || col < 0) return;
  exacto = new Map();
  for (const [es, tr] of Object.entries(TEXTOS)) exacto.set(normal(es), tr[col]);
  // Trozos para frases armadas: solo los de 5 o más caracteres, del más largo al más corto.
  const claves = [...exacto.keys()].filter(k => k.length >= 5).sort((a, b) => b.length - a.length);
  mapaTrozos = new Map(claves.map(k => [k, exacto.get(k)]));
  trozos = new RegExp(claves.map(k => (tieneLetraIni(k) ? "(?<![\\p{L}\\p{N}])" : "") + escRe(k) + (tieneLetraFin(k) ? "(?![\\p{L}\\p{N}])" : "")).join("|"), "gu");
}

/** Traduce un texto en español al idioma de la interfaz (si no lo conoce, lo deja igual). */
export function t(texto) {
  if (col < 0 || texto == null) return texto;
  const s = String(texto);
  const n = normal(s);
  if (!n || !/\p{L}/u.test(n)) return s;
  preparar();
  const ini = s.match(/^\s*/)[0], fin = s.match(/\s*$/)[0];
  if (exacto.has(n)) return ini + exacto.get(n) + fin;
  const r = n.replace(trozos, m => mapaTrozos.get(m) ?? m);
  return r === n ? s : ini + r + fin;
}

// ---------------------------------------------------------------- traducción de la página
const ATRIBUTOS = ["placeholder", "title", "aria-label", "alt"];
const SALTAR = "script, style, code, pre, textarea, [translate='no'], .vista-cv, .no-traducir";
const SALTAR_ATRIBUTOS = "[translate='no'], .vista-cv, .no-traducir";
const hechos = new WeakMap(); // nodo -> último texto que le pusimos (para no traducir dos veces)

function traducirNodoTexto(n) {
  const p = n.parentElement;
  if (!p || p.closest(SALTAR)) return;
  if (hechos.get(n) === n.data) return;
  const nuevo = t(n.data);
  if (nuevo !== n.data) n.data = nuevo;
  hechos.set(n, n.data);
}
function traducirAtributos(el) {
  if (el.closest(SALTAR_ATRIBUTOS)) return;
  for (const a of ATRIBUTOS) {
    const v = el.getAttribute(a);
    if (v) { const nuevo = t(v); if (nuevo !== v) el.setAttribute(a, nuevo); }
  }
}
function traducirArbol(raiz) {
  if (raiz.nodeType === 3) return traducirNodoTexto(raiz);
  if (raiz.nodeType !== 1) return;
  traducirAtributos(raiz);
  if (raiz.matches(SALTAR)) return;
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: n => {
      if (n.nodeType === 1 && n.matches(SALTAR)) { traducirAtributos(n); return NodeFilter.FILTER_REJECT; }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? traducirNodoTexto(n) : traducirAtributos(n);
}

/** Pone el selector de idioma y, si no es español, traduce la página y todo lo que se pinte después. */
export function iniciar() {
  document.documentElement.lang = idioma;
  const sel = document.getElementById("idioma-ui");
  if (sel) {
    sel.innerHTML = Object.entries(IDIOMAS).map(([k, v]) => `<option value="${k}" ${k === idioma ? "selected" : ""}>${v}</option>`).join("");
    sel.onchange = () => cambiarIdioma(sel.value);
  }
  if (col < 0) return;
  // Mensajes de confirmación del navegador
  for (const f of ["confirm", "alert", "prompt"]) {
    const orig = window[f].bind(window);
    window[f] = (m, ...r) => orig(t(m), ...r);
  }
  document.title = t(document.title);
  traducirArbol(document.body);
  new MutationObserver(cambios => {
    for (const c of cambios) {
      if (c.type === "characterData") traducirNodoTexto(c.target);
      else if (c.type === "attributes") { if (c.target.nodeType === 1) traducirAtributos(c.target); }
      else c.addedNodes.forEach(traducirArbol);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
}

/** Instrucción para la IA: las explicaciones al usuario van en su idioma; el CV, en el de la oferta. */
export function instruccionIdioma() {
  if (col < 0) return "";
  const nombre = idioma === "en" ? "inglés" : "portugués";
  return `\n\nIDIOMA DE RESPUESTA: escribe en ${nombre} todos los textos que leerá el usuario (explicaciones, sugerencias, preguntas, motivos, resúmenes, puntos fuertes y débiles, nombres de cursos si existen en ese idioma). ` +
    `Excepciones: el CV y la carta de presentación se escriben en el idioma que se indica en el mensaje (el de la oferta); ` +
    `nombres de puestos, empresas, tecnologías y certificaciones quedan como están; las claves del JSON y los valores fijos que se piden (como si|parcial|no, es|en|pt, remoto|hibrido|presencial) no se traducen.`;
}
