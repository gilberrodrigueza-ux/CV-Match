// Bolsas de empleo con API pública y portales de empresas. Se consultan directo desde el navegador;
// si alguna no responde (caída o bloqueo), se ignora y la búsqueda sigue con las demás.

export const BOLSAS = [
  { id: "getonboard", nombre: "Get on Board", ayuda: "tech LATAM", tambienPresencial: true },
  { id: "remotive", nombre: "Remotive", ayuda: "remoto" },
  { id: "himalayas", nombre: "Himalayas", ayuda: "remoto" },
  { id: "remoteok", nombre: "Remote OK", ayuda: "remoto" },
  { id: "workingnomads", nombre: "Working Nomads", ayuda: "remoto" },
  { id: "jobicy", nombre: "Jobicy", ayuda: "remoto" },
  { id: "arbeitnow", nombre: "Arbeitnow", ayuda: "remoto, sobre todo Europa" },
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

// Get on Board: bolsa de empleos tech de Latinoamérica (remotos y presenciales).
async function getonboard(area) {
  const q = encodeURIComponent(palabraBusqueda(area));
  const d = await traerJSON(`https://www.getonbrd.com/api/v0/search/jobs?query=${q}&per_page=60&expand=${encodeURIComponent('["company"]')}`);
  return (d.data || []).map(j => {
    const a = j.attributes || {};
    const emp = (a.company && a.company.data && a.company.data.attributes && a.company.data.attributes.name)
      || ((j.relationships && j.relationships.company && j.relationships.company.data && j.relationships.company.data.id) || "").replace(/-/g, " ");
    const paises = Array.isArray(a.countries) ? a.countries.join(", ") : (a.countries || "");
    const remoto = a.remote || /remote/.test(a.remote_modality || "");
    return {
      titulo: a.title, empresa: emp, ubicacion: [remoto ? "Remote" : "", paises, a.remote_zone || ""].filter(Boolean).join(" - ") || "LATAM",
      modalidad: remoto ? "remoto" : (a.remote_modality === "hybrid" ? "hibrido" : "presencial"),
      restriccion_remoto: [paises, a.remote_zone].filter(Boolean).join(", "),
      url: (j.links && j.links.public_url) || "", fuente: "Get on Board",
      fecha: a.published_at ? new Date(a.published_at * 1000).toISOString().slice(0, 10) : "",
      salario: a.min_salary ? `USD ${a.min_salary}-${a.max_salary || ""} al mes` : "",
      descripcion: textoPlano([a.description, a.functions, a.desirable].filter(Boolean).join("\n")).slice(0, 7000),
    };
  });
}

async function himalayas(area) {
  const q = encodeURIComponent(palabraBusqueda(area));
  let d;
  try { d = await traerJSON(`https://himalayas.app/jobs/api/search?q=${q}&sort=recent`); }
  catch { d = await traerJSON("https://himalayas.app/jobs/api?limit=100"); }
  return (d.jobs || d.data || []).map(j => {
    const lugares = (j.locationRestrictions || []).map(x => typeof x === "string" ? x : (x.name || x.alpha2 || "")).filter(Boolean);
    return {
      titulo: j.title, empresa: j.companyName, ubicacion: lugares.length ? lugares.join(", ") : "Worldwide", modalidad: "remoto",
      restriccion_remoto: lugares.join(", "), url: j.applicationLink || j.guid || "", fuente: "Himalayas",
      fecha: j.pubDate ? new Date((j.pubDate > 1e12 ? j.pubDate : j.pubDate * 1000)).toISOString().slice(0, 10) : "",
      salario: j.minSalary ? `${j.minSalary}-${j.maxSalary || ""} ${j.currency || ""}` : "",
      descripcion: textoPlano(j.description || j.excerpt).slice(0, 7000),
    };
  });
}

// Remote OK pide mencionarlo como fuente y enlazar a su oferta: se hace en la tarjeta de la oferta.
async function remoteok(area) {
  const tag = palabraBusqueda(area).toLowerCase().split(" ").pop();
  const d = await traerJSON("https://remoteok.com/api?tag=" + encodeURIComponent(tag));
  return (Array.isArray(d) ? d : []).filter(j => j && j.position).map(j => ({
    titulo: j.position, empresa: j.company, ubicacion: j.location || "Worldwide", modalidad: "remoto",
    restriccion_remoto: j.location || "", url: j.url || (j.slug ? "https://remoteok.com/remote-jobs/" + j.slug : ""), fuente: "Remote OK",
    fecha: (j.date || "").slice(0, 10), salario: j.salary_min ? `USD ${j.salary_min}-${j.salary_max || ""} al año` : "",
    descripcion: textoPlano(j.description).slice(0, 7000),
  }));
}

let cacheNomads = null;
async function workingnomads() {
  if (!cacheNomads) {
    const d = await traerJSON("https://www.workingnomads.com/api/exposed_jobs/");
    cacheNomads = (Array.isArray(d) ? d : []).map(j => ({
      titulo: j.title, empresa: j.company_name, ubicacion: j.location || "Remote", modalidad: "remoto",
      restriccion_remoto: j.location || "", url: j.url, fuente: "Working Nomads",
      fecha: (j.pub_date || "").slice(0, 10), salario: "", descripcion: textoPlano(j.description).slice(0, 7000),
    }));
  }
  return cacheNomads;
}

const FUNCIONES = { remotive, jobicy, arbeitnow: () => arbeitnow(), getonboard, himalayas, remoteok, workingnomads: () => workingnomads() };

// ---------------------------------------------------------------- portales de empresas (ATS)
// Muchas empresas publican sus vacantes en un sistema (ATS) con listado público por empresa.

export const ATS_SOPORTADOS = "Greenhouse, Lever, Ashby, SmartRecruiters y Workable";

/** Reconoce el portal a partir del enlace que pega el usuario. Devuelve { tipo, id } o null. */
export function reconocerPortal(url) {
  let u;
  try { u = new URL(/^https?:/i.test(url) ? url : "https://" + url); } catch { return null; }
  const h = u.hostname.toLowerCase(), partes = u.pathname.split("/").filter(Boolean);
  const primero = partes[0];
  if (/(^|\.)greenhouse\.io$/.test(h)) {
    const id = u.searchParams.get("for") || (primero === "embed" ? u.searchParams.get("for") : primero);
    return id ? { tipo: "greenhouse", id } : null;
  }
  if (h === "jobs.lever.co" || h === "jobs.eu.lever.co") return primero ? { tipo: "lever", id: primero, eu: h.includes(".eu.") } : null;
  if (h === "jobs.ashbyhq.com") return primero ? { tipo: "ashby", id: primero } : null;
  if (/(^|\.)smartrecruiters\.com$/.test(h)) return primero ? { tipo: "smartrecruiters", id: primero } : null;
  if (h === "apply.workable.com") return primero ? { tipo: "workable", id: primero } : null;
  if (/\.workable\.com$/.test(h) && h !== "www.workable.com") return { tipo: "workable", id: h.split(".")[0] };
  return null;
}

async function leerPortal(emp) {
  const p = reconocerPortal(emp.url);
  if (!p) throw new Error("portal no soportado");
  const nombre = emp.nombre;
  if (p.tipo === "greenhouse") {
    const d = await traerJSON(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(p.id)}/jobs?content=true`);
    return (d.jobs || []).map(j => ({
      titulo: j.title, empresa: nombre, ubicacion: (j.location && j.location.name) || "", modalidad: /remote/i.test((j.location && j.location.name) || "") ? "remoto" : "",
      url: j.absolute_url, fuente: nombre + " (Greenhouse)", fecha: (j.updated_at || "").slice(0, 10),
      descripcion: textoPlano(textoPlano(j.content || "")).slice(0, 7000),
    }));
  }
  if (p.tipo === "lever") {
    const d = await traerJSON(`https://api${p.eu ? ".eu" : ""}.lever.co/v0/postings/${encodeURIComponent(p.id)}?mode=json`);
    return (Array.isArray(d) ? d : []).map(j => ({
      titulo: j.text, empresa: nombre, ubicacion: (j.categories && (j.categories.location || (j.categories.allLocations || []).join(", "))) || "",
      modalidad: j.workplaceType === "remote" ? "remoto" : j.workplaceType === "hybrid" ? "hibrido" : (j.workplaceType ? "presencial" : ""),
      url: j.hostedUrl, fuente: nombre + " (Lever)", fecha: j.createdAt ? new Date(j.createdAt).toISOString().slice(0, 10) : "",
      descripcion: [j.descriptionPlain, ...(j.lists || []).map(l => l.text + ":\n" + textoPlano(l.content))].filter(Boolean).join("\n").slice(0, 7000),
    }));
  }
  if (p.tipo === "ashby") {
    const d = await traerJSON(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(p.id)}?includeCompensation=true`);
    return (d.jobs || []).filter(j => j.isListed !== false).map(j => ({
      titulo: j.title, empresa: nombre, ubicacion: [j.location, ...(j.secondaryLocations || []).map(x => x.location)].filter(Boolean).join(", "),
      modalidad: j.isRemote || j.workplaceType === "Remote" ? "remoto" : (j.workplaceType === "Hybrid" ? "hibrido" : ""),
      url: j.jobUrl, fuente: nombre + " (Ashby)", fecha: (j.publishedAt || "").slice(0, 10),
      salario: (j.compensation && j.compensation.compensationTierSummary) || "",
      descripcion: (j.descriptionPlain || textoPlano(j.descriptionHtml)).slice(0, 7000),
    }));
  }
  if (p.tipo === "smartrecruiters") {
    const d = await traerJSON(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(p.id)}/postings?limit=100`);
    return (d.content || []).map(j => {
      const l = j.location || {};
      return {
        titulo: j.name, empresa: nombre, ubicacion: [l.remote ? "Remote" : "", l.city, l.country && l.country.toUpperCase()].filter(Boolean).join(", "),
        modalidad: l.remote ? "remoto" : (l.hybrid ? "hibrido" : ""),
        url: `https://jobs.smartrecruiters.com/${encodeURIComponent(p.id)}/${j.id}`, fuente: nombre + " (SmartRecruiters)",
        fecha: (j.releasedDate || "").slice(0, 10), descripcion: "",
      };
    });
  }
  if (p.tipo === "workable") {
    const d = await traerJSON(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(p.id)}`);
    return (d.jobs || []).map(j => ({
      titulo: j.title, empresa: nombre, ubicacion: [j.telecommuting ? "Remote" : "", j.city, j.country].filter(Boolean).join(", "),
      modalidad: j.telecommuting ? "remoto" : "", url: j.url || j.shortlink || j.application_url, fuente: nombre + " (Workable)",
      fecha: (j.published_on || j.created_at || "").slice(0, 10), descripcion: textoPlano(j.description || "").slice(0, 7000),
    }));
  }
  return [];
}

/** Lee los portales de las empresas que sigue el usuario y se queda con los puestos de sus áreas. */
export async function buscarEnEmpresas(empresas, areas, perfil) {
  const errores = [];
  const res = await Promise.all((empresas || []).map(async e => {
    try { return await leerPortal(e); }
    catch (err) { errores.push(`${e.nombre}: ${err.message || "sin respuesta"}`); return []; }
  }));
  const ofertas = [];
  for (const o of res.flat()) {
    if (!o.titulo || tituloExcluido(o.titulo, perfil) || ubicacionSirve(o.ubicacion, perfil) === false) continue;
    const area = areas.find(a => coincideTitulo(o.titulo, a));
    if (area) ofertas.push({ ...o, area: area.nombre });
  }
  return { ofertas, errores };
}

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
