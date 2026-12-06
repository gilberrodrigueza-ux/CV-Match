// Bolsas de empleo remoto con API pública. Se consultan directo desde el navegador;
// si alguna no responde (caída o bloqueo), se ignora y la búsqueda sigue con las demás.

export const BOLSAS = [
  { id: "remotive", nombre: "Remotive" },
  { id: "jobicy", nombre: "Jobicy" },
  { id: "arbeitnow", nombre: "Arbeitnow" },
];

const PAISES_EN = {
  "costa rica": "costa rica", "méxico": "mexico", "mexico": "mexico", "colombia": "colombia", "argentina": "argentina",
  "chile": "chile", "perú": "peru", "peru": "peru", "ecuador": "ecuador", "uruguay": "uruguay", "paraguay": "paraguay",
  "bolivia": "bolivia", "venezuela": "venezuela", "panamá": "panama", "panama": "panama", "guatemala": "guatemala",
  "honduras": "honduras", "el salvador": "el salvador", "nicaragua": "nicaragua", "república dominicana": "dominican republic",
  "puerto rico": "puerto rico", "brasil": "brazil", "brazil": "brazil", "españa": "spain", "spain": "spain",
  "estados unidos": "united states", "canadá": "canada", "canada": "canada", "alemania": "germany", "francia": "france",
  "portugal": "portugal", "reino unido": "united kingdom", "italia": "italy", "países bajos": "netherlands",
};

const REGION_TERMINOS = {
  "LATAM": ["latam", "latin america", "latinoamérica", "latinoamerica", "south america", "central america", "americas"],
  "Norteamérica": ["north america", "americas", "usa", "united states", "canada"],
  "Europa": ["europe", "emea", "eu ", "european"],
  "Asia-Pacífico": ["apac", "asia", "pacific"],
  "África y Medio Oriente": ["emea", "africa", "middle east", "mena"],
};

export function paisEn(pais) {
  const k = (pais || "").trim().toLowerCase();
  return PAISES_EN[k] || k;
}

// Evaluación local de la ubicación: true (sirve), false (no sirve) o null (no se sabe; lo decide la IA).
export function ubicacionSirve(ubic, perfil) {
  const u = " " + (ubic || "").toLowerCase() + " ";
  if (!u.trim()) return null;
  const m = new Set(perfil.modalidades || []);
  const pais = paisEn(perfil.pais);
  if (pais && u.includes(pais)) return true;
  for (const d of perfil.paisesDestino || []) if (u.includes(paisEn(d))) return true;
  if ((m.has("remoto_region") || m.has("remoto_mundial")) && (REGION_TERMINOS[perfil.region] || []).some(t => u.includes(t))) return true;
  if (/\bonly\b|must (be|reside)|residents? of/.test(u)) return false;
  if (m.has("remoto_mundial") && ["worldwide", "anywhere", "global", "all countries", "any location"].some(t => u.includes(t))) return true;
  // Menciona otro país o región conocida que no es del candidato: no sirve.
  const conocidos = [...new Set(Object.values(PAISES_EN))].concat(Object.values(REGION_TERMINOS).flat(), [" us ", "usa", " uk ", "india", "philippines", "australia"]);
  if (conocidos.some(t => u.includes(t))) return false;
  return null;
}

export function textoPlano(html) {
  if (!html) return "";
  const d = new DOMParser().parseFromString(html, "text/html");
  return (d.body.textContent || "").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

async function traerJSON(url, ms = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

export function coincideTitulo(titulo, area) {
  const t = " " + (titulo || "").toLowerCase() + " ";
  return (area.terminos || []).some(x => t.includes(x.toLowerCase()));
}

function palabraBusqueda(area) {
  // Primera alternativa de la consulta: "cloud engineer OR ..." -> "cloud engineer"
  return (area.consulta || area.nombre).split(/\s+OR\s+/i)[0].replace(/["()]/g, "").trim();
}

async function remotive(area) {
  const d = await traerJSON("https://remotive.com/api/remote-jobs?limit=60&search=" + encodeURIComponent(palabraBusqueda(area)));
  return (d.jobs || []).map(j => ({
    titulo: j.title, empresa: j.company_name, ubicacion: j.candidate_required_location || "Remote",
    modalidad: "remoto", restriccion_remoto: j.candidate_required_location || "", url: j.url, fuente: "Remotive",
    fecha: (j.publication_date || "").slice(0, 10), salario: j.salary || "", descripcion: textoPlano(j.description).slice(0, 7000),
  }));
}

async function jobicy(area) {
  const tag = palabraBusqueda(area).split(" ")[0];
  const d = await traerJSON("https://jobicy.com/api/v2/remote-jobs?count=50&tag=" + encodeURIComponent(tag));
  return (d.jobs || []).map(j => ({
    titulo: j.jobTitle, empresa: j.companyName, ubicacion: j.jobGeo || "Remote", modalidad: "remoto",
    restriccion_remoto: j.jobGeo || "", url: j.url, fuente: "Jobicy", fecha: (j.pubDate || "").slice(0, 10),
    salario: j.annualSalaryMin ? `${j.annualSalaryMin}-${j.annualSalaryMax || ""} ${j.salaryCurrency || ""}` : "",
    descripcion: textoPlano(j.jobDescription || j.jobExcerpt).slice(0, 7000),
  }));
}

let cacheArbeitnow = null;
async function arbeitnow() {
  if (!cacheArbeitnow) {
    const d = await traerJSON("https://www.arbeitnow.com/api/job-board-api");
    cacheArbeitnow = (d.data || []).filter(j => j.remote).map(j => ({
      titulo: j.title, empresa: j.company_name, ubicacion: j.location || "Remote", modalidad: "remoto",
      restriccion_remoto: j.location || "", url: j.url, fuente: "Arbeitnow",
      fecha: j.created_at ? new Date(j.created_at * 1000).toISOString().slice(0, 10) : "",
      salario: "", descripcion: textoPlano(j.description).slice(0, 7000),
    }));
  }
  return cacheArbeitnow;
}

const FUNCIONES = { remotive, jobicy, arbeitnow: () => arbeitnow() };

/** Busca en las bolsas elegidas para un área. Devuelve { ofertas, errores }. */
export async function buscarEnBolsas(bolsas, area, perfil) {
  const errores = [];
  const res = await Promise.all(bolsas.map(async b => {
    try { return await FUNCIONES[b](area); }
    catch (e) { errores.push(`${b}: ${e.message || "sin respuesta"}`); return []; }
  }));
  const hace45 = Date.now() - 45 * 864e5;
  const ofertas = res.flat().filter(o =>
    coincideTitulo(o.titulo, area)
    && !tituloExcluido(o.titulo, perfil)
    && ubicacionSirve(o.ubicacion, perfil) !== false
    && (!o.fecha || Date.parse(o.fecha) > hace45 || isNaN(Date.parse(o.fecha))));
  return { ofertas, errores };
}

const normal = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Clave para detectar la misma oferta publicada en varios sitios: empresa + puesto normalizados. */
export function claveEmpresaPuesto(o) {
  const emp = normal(o.empresa).replace(/\(.*?\)/g, "").replace(/\b(inc|llc|ltd|s\.?a|corp|corporation|gmbh|co)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const pue = normal(o.titulo).replace(/\(.*?\)|\[.*?\]/g, "").replace(/\b(remote|remoto|hybrid|hibrido|latam|100%)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return emp && pue ? emp + "|" + pue : "";
}

/** true si el título contiene alguna palabra que el usuario pidió excluir. */
export function tituloExcluido(titulo, perfil) {
  const t = normal(titulo);
  return (perfil.excluir || "").split(",").map(x => normal(x).trim()).filter(Boolean).some(x => t.includes(x));
}

export function claveOferta(o) {
  if (o.url) return o.url.replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase();
  return ((o.titulo || "") + "|" + (o.empresa || "")).toLowerCase();
}
