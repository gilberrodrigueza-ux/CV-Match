// Almacenamiento local: todo vive en el navegador del usuario (localStorage).
// Nada se envía a ningún servidor propio; solo a la API de Anthropic y a las bolsas de empleo.

const K_INDICE = "cvm.perfiles";
const K_ACTIVO = "cvm.activo";
const kPerfil = id => "cvm.perfil." + id;
const kClaveSesion = id => "cvm.key." + id;

function leer(k, defecto) {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : defecto; } catch { return defecto; }
}
function escribir(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; }
  catch (e) {
    console.error(e);
    alert("No se pudo guardar: el almacenamiento del navegador está lleno. Borra ofertas antiguas del historial o exporta y elimina perfiles que no uses.");
    return false;
  }
}

export function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function perfilVacio() {
  return {
    id: nuevoId(), creado: new Date().toISOString(), version: 1,
    alias: "", nombre: "", email: "", telefono: "", linkedin: "", ciudad: "", pais: "",
    apiKey: "", geminiKey: "", recordarClave: true,
    cvTexto: "", cvArchivo: "",
    campo: "", areas: [], areasPropias: [], seniority: "", idiomas: "Español nativo",
    modalidades: ["remoto_mundial", "remoto_region"], region: "LATAM", paisesDestino: [],
    idiomaOfertas: "ambos", excluir: "", salarioMinimo: "",
    modeloBusqueda: "claude-haiku-5-5", modeloRedaccion: "claude-sonnet-5-5",
    hechos: [],       // {requisito, respuesta, tiene: si|parcial|no, fecha}
    ofertas: [],      // ofertas encontradas (las más recientes primero)
    vistas: [],       // claves de ofertas ya vistas o descartadas
    historial: [],    // postulaciones con CV generado y estado
    gasto: { usd: 0, llamadas: 0, busquedas: 0 },
  };
}

export function listarPerfiles() { return leer(K_INDICE, []); }

export function cargarPerfil(id) {
  const p = leer(kPerfil(id), null);
  if (!p) return null;
  if (!p.recordarClave) {
    let k = {};
    try { k = JSON.parse(sessionStorage.getItem(kClaveSesion(id)) || "{}"); } catch { k = {}; }
    p.apiKey = k.apiKey || ""; p.geminiKey = k.geminiKey || "";
  }
  return Object.assign(perfilVacio(), p, { id });
}

export function guardarPerfil(p) {
  const copia = { ...p };
  if (!p.recordarClave) {
    sessionStorage.setItem(kClaveSesion(p.id), JSON.stringify({ apiKey: p.apiKey || "", geminiKey: p.geminiKey || "" }));
    copia.apiKey = ""; copia.geminiKey = "";
  } else {
    sessionStorage.removeItem(kClaveSesion(p.id));
  }
  // Límites para no llenar el almacenamiento del navegador
  copia.ofertas = (copia.ofertas || []).slice(0, 150);
  copia.vistas = (copia.vistas || []).slice(-2000);
  copia.historial = (copia.historial || []).slice(0, 300);
  if (!escribir(kPerfil(p.id), copia)) return false;
  const idx = listarPerfiles().filter(x => x.id !== p.id);
  idx.unshift({ id: p.id, alias: p.alias || p.nombre || "Perfil", campo: p.campo });
  escribir(K_INDICE, idx);
  return true;
}

export function borrarPerfil(id) {
  localStorage.removeItem(kPerfil(id));
  sessionStorage.removeItem(kClaveSesion(id));
  escribir(K_INDICE, listarPerfiles().filter(x => x.id !== id));
  if (perfilActivo() === id) localStorage.removeItem(K_ACTIVO);
}

export function perfilActivo() { return leer(K_ACTIVO, null); }
export function activarPerfil(id) { escribir(K_ACTIVO, id); }
export function cerrarPerfil() { localStorage.removeItem(K_ACTIVO); }

// Exportar/importar: permite llevar el perfil a otra computadora o hacer respaldo.
export function exportarPerfil(p, incluirClave) {
  const datos = { ...p, apiKey: incluirClave ? p.apiKey : "", geminiKey: incluirClave ? p.geminiKey : "" };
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
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith("cvm.")) total += (localStorage.getItem(k) || "").length * 2;
  }
  return total; // bytes aproximados (UTF-16)
}
