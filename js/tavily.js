// Tavily: buscador web para IA, con 1000 búsquedas gratis al mes. CV Match lo usa para encontrar
// ofertas y luego la IA elegida (Claude o Gemini) solo lee esos resultados, lo que sale mucho más barato
// que la búsqueda web integrada de la IA. Cada usuario usa su propia clave.

import { ErrorIA, modoServicio } from "./ia.js?v=202612111735";
import * as S from "./servicio.js?v=202612111735";

const URL_TAVILY = "https://api.tavily.com/search";

function errorTavily(estado, cuerpo) {
  const t = (cuerpo && cuerpo.detail && (cuerpo.detail.error || cuerpo.detail)) || "";
  if (estado === 401) return new ErrorIA("Tu clave de Tavily no es válida. Revísala en Mi perfil → Claves.", "tavily_clave");
  if (estado === 432 || estado === 433) return new ErrorIA("Se acabaron las búsquedas de tu plan de Tavily este mes.", "tavily_limite");
  if (estado === 429) return new ErrorIA("Tavily recibió demasiadas búsquedas seguidas. Espera un minuto.", "tavily_limite");
  return new ErrorIA(`Error de Tavily (${estado}): ${typeof t === "string" ? t : JSON.stringify(t)}`, "tavily_otro");
}

/** Una búsqueda en Tavily. Devuelve [{titulo, url, contenido, fecha}]. */
export async function buscarTavily(clave, consulta, { senal, maxResultados = 10, periodo = "month" } = {}) {
  if (modoServicio()) {
    try { return (await S.buscar(consulta)).resultados || []; }
    catch (e) { throw new ErrorIA(e.message, e.codigo === "limite" ? "saldo" : "tavily_otro"); }
  }
  let r;
  try {
    r = await fetch(URL_TAVILY, {
      method: "POST", signal: senal,
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + clave },
      body: JSON.stringify({
        query: consulta.slice(0, 380), search_depth: "basic", topic: "general",
        max_results: maxResultados, time_range: periodo, include_answer: false, include_raw_content: false,
      }),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ErrorIA("No hay conexión con Tavily.", "tavily_red");
  }
  const datos = await r.json().catch(() => null);
  if (!r.ok) throw errorTavily(r.status, datos);
  return ((datos && datos.results) || []).map(x => ({
    titulo: x.title || "", url: x.url || "", contenido: (x.content || "").slice(0, 1200), fecha: x.published_date || "",
  }));
}

/** Dirección más fácil de leer para algunos portales (LinkedIn: la página pública de la oferta, sin sesión). */
export function urlParaLeer(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
      const id = (u.searchParams.get("currentJobId") || (u.pathname.match(/(\d{8,})\/?$/) || [])[1]);
      if (id) return `https://www.linkedin.com/jobs/view/${id}`;
    }
  } catch { /* sigue */ }
  return url;
}

/** Lee el texto de una página con Tavily Extract (1 crédito básico; 2 avanzado). Devuelve "" si no pudo. */
export async function extraerTavily(clave, url, { senal } = {}) {
  const avanzado = /linkedin\.com|indeed\.|glassdoor\.|myworkdayjobs\.com|computrabajo|bumeran/i.test(url);
  let r;
  try {
    r = await fetch("https://api.tavily.com/extract", {
      method: "POST", signal: senal,
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + clave },
      body: JSON.stringify({ urls: [url], extract_depth: avanzado ? "advanced" : "basic", format: "text", timeout: 30 }),
    });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ErrorIA("No hay conexión con Tavily.", "tavily_red");
  }
  const datos = await r.json().catch(() => null);
  if (!r.ok) throw errorTavily(r.status, datos);
  const res = ((datos && datos.results) || [])[0];
  return (res && res.raw_content) || "";
}

export async function probarTavily(clave) {
  await buscarTavily(clave, "cloud engineer job opening", { maxResultados: 1 });
  return true;
}

/** Consultas de Tavily para un área según dónde quiere trabajar el usuario (máximo 2 por área). */
export function consultasTavily(perfil, area) {
  const alternativas = (area.consulta || area.nombre).split(/\s+OR\s+/i).map(s => s.replace(/["()]/g, "").trim()).filter(Boolean).slice(0, 3);
  const puestos = alternativas.join(" OR ");
  const m = new Set(perfil.modalidades || []);
  const consultas = [];
  const remoto = m.has("remoto_mundial") || m.has("remoto_region");
  const region = m.has("remoto_region") ? (perfil.region || "LATAM") : "worldwide";
  if (area.soloWeb) {
    // Búsqueda "remoto desde <país>": solo consultas de remoto que nombran el país.
    if (perfil.pais) consultas.push(`remote ${puestos} job hiring in ${perfil.pais}`, `trabajo remoto ${puestos} desde ${perfil.pais}`);
    return consultas;
  }
  // Remoto contratando desde el país del candidato o su región (ej. "remote Costa Rica OR LATAM")
  if (remoto) consultas.push(`${puestos} remote job opening ${perfil.pais ? perfil.pais + " OR " : ""}${region} hiring`);
  if (m.has("mi_pais") && perfil.pais) consultas.push(`${puestos} empleo vacante ${perfil.pais}`);
  if (m.has("otros_paises") && (perfil.paisesDestino || []).length) consultas.push(`${puestos} job opening ${perfil.paisesDestino.slice(0, 3).join(" OR ")}`);
  if (!consultas.length) consultas.push(`${puestos} remote job opening`);
  return consultas.slice(0, 2);
}
