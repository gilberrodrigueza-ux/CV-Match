// Almacenamiento local: todo vive en el navegador del usuario.
// Los perfiles (CV, respuestas, ofertas, postulaciones) se guardan en IndexedDB, que admite
// cientos de MB; el índice de perfiles y el perfil activo, en localStorage.
// Nada se envía a ningún servidor propio: solo a la IA elegida y a las bolsas de empleo.

const K_INDICE = "cvm.perfiles";
const K_ACTIVO = "cvm.activo";
const kPerfilLS = id => "cvm.perfil." + id;        // formato anterior (localStorage)
const kClaveSesion = id => "cvm.key." + id;
const BD = "cvmatch", ALMACEN = "perfiles";

import * as C from "./cifrado.js?v=202612102049";

const memoria = new Map();   // id -> registro tal como se guarda (perfil plano, o {cifrado, sal, iv, datos})
const abiertos = new Map();  // id -> { perfil, llave } de perfiles con contraseña ya desbloqueados en esta sesión
const colas = new Map();     // id -> promesa de la última escritura (para guardar en orden)
const kLlave = id => "cvm.llave." + id;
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
    // Perfiles con contraseña desbloqueados antes en esta sesión del navegador
    for (const [id, reg] of memoria) {
      const k = sessionStorage.getItem(kLlave(id));
      if (reg && reg.cifrado && k) {
        try { const llave = await C.importarLlave(k); abiertos.set(id, { perfil: await C.descifrar(llave, reg), llave }); }
        catch { sessionStorage.removeItem(kLlave(id)); }
      }
    }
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
    propioUrl: "", propioKey: "", propioModelo: "", // mi propio modelo (formato OpenAI)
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
    diagnostico: null,  // revisión general del CV: fuertes, puntos negativos y mejoras
    brechasCache: {},   // clave de oferta -> requisitos comparados contra el CV
    top5: null,         // {fecha, lista}: habilidades a aprender con cursos
    planEstudio: {},    // habilidad -> {estado, detalle}
    capacitacionExtra: [],  // habilidades agregadas desde una oferta: {habilidad, oferta, fecha}
    cursosCapacitacion: {}, // habilidad (minúsculas) -> {certificacion_sugerida, cursos} buscados en «Mi capacitación»
  };
}

export function listarPerfiles() { return leer(K_INDICE, []); }

export const estaProtegido = id => !!(memoria.get(id) && memoria.get(id).cifrado);
export const estaAbierto = id => !estaProtegido(id) || abiertos.has(id);

/** Abre un perfil con contraseña. Lanza "Contraseña incorrecta." si no coincide. */
export async function desbloquear(id, contrasena) {
  const reg = memoria.get(id);
  if (!reg || !reg.cifrado) return true;
  const llave = await C.derivarLlave(contrasena, reg.sal, reg.iter);
  const perfil = await C.descifrar(llave, reg);
  abiertos.set(id, { perfil, llave });
  sessionStorage.setItem(kLlave(id), await C.exportarLlave(llave));
  return true;
}

/** Cierra la sesión de un perfil con contraseña: hay que volver a escribirla para entrar. */
export function bloquear(id) {
  abiertos.delete(id);
  sessionStorage.removeItem(kLlave(id));
}

function escribirRegistro(id, reg) {
  memoria.set(id, reg);
  if (bd) {
    const anterior = colas.get(id) || Promise.resolve();
    colas.set(id, anterior.then(() => operacion("readwrite", st => st.put(reg, id))).catch(e => { console.error(e); avisarLleno(); }));
    return true;
  }
  return escribir(kPerfilLS(id), reg);
}

function actualizarIndice(p, protegido) {
  const idx = listarPerfiles().filter(x => x.id !== p.id);
  idx.unshift({ id: p.id, alias: p.alias || p.nombre || "Perfil", campo: p.campo, protegido: !!protegido });
  escribir(K_INDICE, idx);
}

/** Protege el perfil con contraseña (o la cambia). Las claves de IA quedan guardadas cifradas dentro del perfil. */
export async function ponerContrasena(p, contrasena) {
  const sal = C.nuevaSal();
  const llave = await C.derivarLlave(contrasena, sal);
  const copia = recortar(structuredClone(p));
  copia.recordarClave = true;
  abiertos.set(p.id, { perfil: copia, llave });
  sessionStorage.setItem(kLlave(p.id), await C.exportarLlave(llave));
  sessionStorage.removeItem(kClaveSesion(p.id));
  escribirRegistro(p.id, { cifrado: true, sal, iter: C.ITERACIONES_PBKDF2, ...(await C.cifrar(llave, copia)) });
  actualizarIndice(p, true);
}

export function quitarContrasena(p) {
  abiertos.delete(p.id);
  sessionStorage.removeItem(kLlave(p.id));
  memoria.delete(p.id);
  guardarPerfil(p);
}

function recortar(copia) {
  const grande = !!bd;
  copia.ofertas = (copia.ofertas || []).slice(0, grande ? 600 : 150);
  copia.vistas = (copia.vistas || []).slice(grande ? -10000 : -2000);
  copia.historial = (copia.historial || []).slice(0, grande ? 2000 : 300);
  return copia;
}

export function cargarPerfil(id) {
  const reg = memoria.get(id);
  if (!reg) return null;
  if (reg.cifrado) {
    const a = abiertos.get(id);
    return a ? Object.assign(perfilVacio(), structuredClone(a.perfil), { id }) : null;
  }
  const guardado = reg;
  const p = structuredClone(guardado);
  if (!p.recordarClave) {
    let k = {};
    try { k = JSON.parse(sessionStorage.getItem(kClaveSesion(id)) || "{}"); } catch { k = {}; }
    p.apiKey = k.apiKey || ""; p.geminiKey = k.geminiKey || ""; p.tavilyKey = k.tavilyKey || ""; p.propioKey = k.propioKey || "";
  }
  return Object.assign(perfilVacio(), p, { id });
}

export function guardarPerfil(p) {
  // Perfil con contraseña: se guarda cifrado (claves de IA incluidas).
  const abierto = abiertos.get(p.id);
  if (abierto && nube && p.id === ID_NUBE) {
    // Perfil de una cuenta: se cifra aquí y se sube cifrado; el servidor no puede leerlo.
    const copia = recortar(structuredClone(p));
    abierto.perfil = copia;
    const anterior = colas.get(p.id) || Promise.resolve();
    colas.set(p.id, anterior.then(async () => {
      nube.registro = { ...nube.registro, ...(await C.cifrar(abierto.llave, copia)) };
      nube.subir(nube.registro);
    }).catch(e => console.error(e)));
    return true;
  }
  if (abierto) {
    const copia = recortar(structuredClone(p));
    abierto.perfil = copia;
    const reg = memoria.get(p.id);
    const anterior = colas.get(p.id) || Promise.resolve();
    colas.set(p.id, anterior.then(async () => {
      const nuevo = { cifrado: true, sal: reg.sal, iter: reg.iter, ...(await C.cifrar(abierto.llave, copia)) };
      memoria.set(p.id, nuevo);
      if (bd) await operacion("readwrite", st => st.put(nuevo, p.id));
      else if (!escribir(kPerfilLS(p.id), nuevo)) throw new Error("lleno");
    }).catch(e => { console.error(e); avisarLleno(); }));
    actualizarIndice(p, true);
    return true;
  }
  const copia = structuredClone(p);
  if (!p.recordarClave) {
    sessionStorage.setItem(kClaveSesion(p.id), JSON.stringify({ apiKey: p.apiKey || "", geminiKey: p.geminiKey || "", tavilyKey: p.tavilyKey || "", propioKey: p.propioKey || "" }));
    copia.apiKey = ""; copia.geminiKey = ""; copia.tavilyKey = ""; copia.propioKey = "";
  } else {
    sessionStorage.removeItem(kClaveSesion(p.id));
  }
  recortar(copia);
  if (!escribirRegistro(p.id, copia)) return false;
  actualizarIndice(p, false);
  return true;
}

export function borrarPerfil(id) {
  memoria.delete(id);
  bloquear(id);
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
// Si el perfil tiene contraseña, el respaldo sale cifrado con la misma contraseña.
export async function exportarPerfil(p, incluirClave) {
  const datos = { ...p, apiKey: incluirClave ? p.apiKey : "", geminiKey: incluirClave ? p.geminiKey : "", tavilyKey: incluirClave ? p.tavilyKey : "", propioKey: incluirClave ? p.propioKey : "" };
  const abierto = p.id === ID_NUBE ? null : abiertos.get(p.id);
  let contenido;
  if (abierto) {
    const reg = memoria.get(p.id);
    contenido = { app: "cvmatch-web", version: 1, cifrado: true, alias: p.alias, sal: reg.sal, iter: reg.iter, ...(await C.cifrar(abierto.llave, datos)) };
  } else {
    contenido = { app: "cvmatch-web", version: 1, perfil: datos };
  }
  return new Blob([JSON.stringify(contenido, null, 1)], { type: "application/json" });
}

/** true si el respaldo está cifrado y hay que pedir la contraseña antes de importarlo. */
export function respaldoCifrado(texto) {
  try { const d = JSON.parse(texto); return d.app === "cvmatch-web" && !!d.cifrado; } catch { return false; }
}

/** Lee un respaldo (cifrado o no) y devuelve sus datos, sin guardarlos. */
export async function leerRespaldo(texto, contrasena) {
  let d;
  try { d = JSON.parse(texto); } catch { throw new Error("El archivo no es un respaldo de CV Match."); }
  if (d.app !== "cvmatch-web" || (!d.perfil && !d.cifrado)) throw new Error("El archivo no es un respaldo de CV Match.");
  if (!d.cifrado) return { datos: d.perfil, cifrado: false };
  if (!contrasena) throw new Error("Este respaldo tiene contraseña: escríbela para importarlo.");
  return { datos: await C.descifrar(await C.derivarLlave(contrasena, d.sal, d.iter), d), cifrado: true };
}

export async function importarPerfil(texto, contrasena) {
  const { datos, cifrado } = await leerRespaldo(texto, contrasena);
  const d = { cifrado };
  const p = Object.assign(perfilVacio(), datos);
  if (listarPerfiles().some(x => x.id === p.id)) p.id = nuevoId();
  if (!p.apiKey && !p.geminiKey && !p.propioKey) p.recordarClave = true;
  if (d.cifrado) await ponerContrasena(p, contrasena);
  else guardarPerfil(p);
  return p;
}

export async function esperarGuardado() { await Promise.all([...colas.values()]); }

export function usoAlmacen() {
  let total = 0;
  for (const p of memoria.values()) total += JSON.stringify(p).length;
  return { bytes: total, tipo: bd ? "IndexedDB" : "localStorage" };
}

// ---------------------------------------------------------------- Modo servicio: perfil de una cuenta
// El perfil vive cifrado en la nube con una llave de datos que solo se abre con la contraseña
// (o el código de recuperación). En este navegador solo queda en memoria mientras la sesión está abierta.
export const ID_NUBE = "nube";
let nube = null; // { registro, subir }

/** Abre el perfil de la cuenta. registro: el sobre guardado en la nube (o uno nuevo); subir(registro): lo guarda. */
export async function abrirNube(registro, dek, subir) {
  let datos = null;
  if (registro.datos) datos = await C.descifrar(dek, registro);
  nube = { registro, subir };
  const p = Object.assign(perfilVacio(), datos || {}, { id: ID_NUBE });
  memoria.set(ID_NUBE, { cifrado: true, nube: true });
  abiertos.set(ID_NUBE, { perfil: p, llave: dek });
  escribir(K_ACTIVO, ID_NUBE);
  return p;
}
export function cerrarNube() {
  nube = null;
  abiertos.delete(ID_NUBE);
  memoria.delete(ID_NUBE);
  if (perfilActivo() === ID_NUBE) localStorage.removeItem(K_ACTIVO);
}
export const sobreNube = () => nube && nube.registro;
export function actualizarSobreNube(registro) { if (nube) nube.registro = registro; }
export const llaveNube = () => (abiertos.get(ID_NUBE) || {}).llave || null;
