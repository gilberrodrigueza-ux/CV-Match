// Almacenamiento local: todo vive en el navegador del usuario.
// Los perfiles (CV, respuestas, ofertas, postulaciones) se guardan en IndexedDB, que admite
// cientos de MB; el índice de perfiles y el perfil activo, en localStorage.
// Nada se envía a ningún servidor propio: solo a la IA elegida y a las bolsas de empleo.

const K_INDICE = "cvm.perfiles";
const K_ACTIVO = "cvm.activo";
const kPerfilLS = id => "cvm.perfil." + id;        // formato anterior (localStorage)
const kClaveSesion = id => "cvm.key." + id;
const BD = "cvmatch", ALMACEN = "perfiles";

const memoria = new Map();   // id -> perfil guardado (copia en memoria para lectura inmediata)
let bd = null;               // conexión a IndexedDB (null si el navegador no la permite)

function leer(k, defecto) {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : defecto; } catch { return defecto; }
}
function escribir(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; }
  catch (e) { console.error(e); avisarLleno(); return false; }
}
let avisado = false;
function avisarLleno() {
  if (avisado) return;
  avisado = true;
  alert("No se pudo guardar: el almacenamiento del navegador está lleno. Borra postulaciones u ofertas antiguas, o exporta y elimina perfiles que no uses.");
}

function abrirBD() {
  return new Promise((ok, mal) => {
    if (!("indexedDB" in window)) return mal(new Error("sin IndexedDB"));
    const r = indexedDB.open(BD, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ALMACEN);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
    r.onblocked = () => mal(new Error("IndexedDB bloqueada"));
  });
}
function operacion(modo, fn) {
  return new Promise((ok, mal) => {
    const tx = bd.transaction(ALMACEN, modo);
    const st = tx.objectStore(ALMACEN);
    const req = fn(st);
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = () => mal(tx.error);
    tx.onabort = () => mal(tx.error);
  });
}

/** Debe llamarse una vez al iniciar la app: abre IndexedDB, migra datos antiguos y carga los perfiles. */
export async function iniciar() {
  try {
    bd = await abrirBD();
    const ids = await operacion("readonly", st => st.getAllKeys());
    const todos = await operacion("readonly", st => st.getAll());
    ids.forEach((id, i) => memoria.set(id, todos[i]));
    // Migrar perfiles guardados con la versión anterior (localStorage)
    for (const { id } of listarPerfiles()) {
      const viejo = leer(kPerfilLS(id), null);
      if (viejo && !memoria.has(id)) {
        memoria.set(id, viejo);
        await operacion("readwrite", st => st.put(viejo, id));
      }
      if (viejo) localStorage.removeItem(kPerfilLS(id));
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) {
    // Sin IndexedDB (modo privado de algunos navegadores): se usa localStorage, con menos espacio.
    console.warn("IndexedDB no disponible, se usa localStorage:", e);
    bd = null;
    for (const { id } of listarPerfiles()) {
      const p = leer(kPerfilLS(id), null);
      if (p) memoria.set(id, p);
    }
  }
}

export function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function perfilVacio() {
  return {
    id: nuevoId(), creado: new Date().toISOString(), version: 1,
    alias: "", nombre: "", email: "", telefono: "", linkedin: "", ciudad: "", pais: "",
    apiKey: "", geminiKey: "", tavilyKey: "", recordarClave: true,
    cvTexto: "", cvArchivo: "",
    campo: "", areas: [], areasPropias: [], seniority: "", idiomas: "Español nativo",
    modalidades: ["remoto_mundial", "remoto_region"], region: "LATAM", paisesDestino: [],
    idiomaOfertas: "ambos", excluir: "", salarioMinimo: "",
    modeloBusqueda: "claude-haiku-5-5", modeloRedaccion: "claude-sonnet-5-5",
    horasEntreBusquedas: 6,
    empresas: [],     // empresas que sigue: {nombre, url} del portal de empleo (Greenhouse, Lever, etc.)
    ultimaBusquedaArea: {}, // nombre de área -> fecha ISO de la última búsqueda web
    hechos: [],       // {requisito, respuesta, tiene: si|parcial|no, fecha}
    ofertas: [],      // ofertas encontradas (las más recientes primero)
    vistas: [],       // claves de ofertas ya vistas o descartadas
    historial: [],    // postulaciones con CV generado y estado
    gasto: { usd: 0, llamadas: 0, busquedas: 0, tavily: 0 },
  };
}

export function listarPerfiles() { return leer(K_INDICE, []); }

export function cargarPerfil(id) {
  const guardado = memoria.get(id);
  if (!guardado) return null;
  const p = structuredClone(guardado);
  if (!p.recordarClave) {
    let k = {};
    try { k = JSON.parse(sessionStorage.getItem(kClaveSesion(id)) || "{}"); } catch { k = {}; }
    p.apiKey = k.apiKey || ""; p.geminiKey = k.geminiKey || ""; p.tavilyKey = k.tavilyKey || "";
  }
  return Object.assign(perfilVacio(), p, { id });
}

export function guardarPerfil(p) {
  const copia = structuredClone(p);
  if (!p.recordarClave) {
    sessionStorage.setItem(kClaveSesion(p.id), JSON.stringify({ apiKey: p.apiKey || "", geminiKey: p.geminiKey || "", tavilyKey: p.tavilyKey || "" }));
    copia.apiKey = ""; copia.geminiKey = ""; copia.tavilyKey = "";
  } else {
    sessionStorage.removeItem(kClaveSesion(p.id));
  }
  // Límites razonables (con IndexedDB hay mucho espacio; en localStorage se recorta más)
  const grande = !!bd;
  copia.ofertas = (copia.ofertas || []).slice(0, grande ? 600 : 150);
  copia.vistas = (copia.vistas || []).slice(grande ? -10000 : -2000);
  copia.historial = (copia.historial || []).slice(0, grande ? 2000 : 300);

  memoria.set(p.id, copia);
  if (bd) {
    operacion("readwrite", st => st.put(copia, p.id)).catch(e => { console.error(e); avisarLleno(); });
  } else if (!escribir(kPerfilLS(p.id), copia)) {
    return false;
  }
  const idx = listarPerfiles().filter(x => x.id !== p.id);
  idx.unshift({ id: p.id, alias: p.alias || p.nombre || "Perfil", campo: p.campo });
  escribir(K_INDICE, idx);
  return true;
}

export function borrarPerfil(id) {
  memoria.delete(id);
  if (bd) operacion("readwrite", st => st.delete(id)).catch(console.error);
  localStorage.removeItem(kPerfilLS(id));
  sessionStorage.removeItem(kClaveSesion(id));
  escribir(K_INDICE, listarPerfiles().filter(x => x.id !== id));
  if (perfilActivo() === id) localStorage.removeItem(K_ACTIVO);
}

export function perfilActivo() { return leer(K_ACTIVO, null); }
export function activarPerfil(id) { escribir(K_ACTIVO, id); }
export function cerrarPerfil() { localStorage.removeItem(K_ACTIVO); }

// Exportar/importar: permite llevar el perfil a otra computadora o hacer respaldo.
export function exportarPerfil(p, incluirClave) {
  const datos = { ...p, apiKey: incluirClave ? p.apiKey : "", geminiKey: incluirClave ? p.geminiKey : "", tavilyKey: incluirClave ? p.tavilyKey : "" };
  return new Blob([JSON.stringify({ app: "cvmatch-web", version: 1, perfil: datos }, null, 1)], { type: "application/json" });
}

export function importarPerfil(texto) {
  const d = JSON.parse(texto);
  if (d.app !== "cvmatch-web" || !d.perfil) throw new Error("El archivo no es un respaldo de CV Match.");
  const p = Object.assign(perfilVacio(), d.perfil);
  if (listarPerfiles().some(x => x.id === p.id)) p.id = nuevoId();
  if (!p.apiKey && !p.geminiKey) p.recordarClave = true;
  guardarPerfil(p);
  return p;
}

export function usoAlmacen() {
  let total = 0;
  for (const p of memoria.values()) total += JSON.stringify(p).length;
  return { bytes: total, tipo: bd ? "IndexedDB" : "localStorage" };
}
