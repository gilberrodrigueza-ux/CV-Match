// Modo servicio: cuentas (Supabase Auth), perfil cifrado en la nube y llamadas al servidor de CV Match.
// La contraseña real nunca sale del navegador: a Supabase se le manda un secreto derivado de ella,
// y el perfil se cifra antes de subirlo.

import { SERVICIO } from "./config.js?v=202612071433";
import * as C from "./cifrado.js?v=202612071433";
import { idioma } from "./i18n.js?v=202612071433";

const K_SESION = "cvm.sesion";
const K_DEK = "cvm.dek";

export const configurado = () => !!(SERVICIO.activo && SERVICIO.supabaseUrl && SERVICIO.supabaseAnonKey && SERVICIO.apiUrl);
/** El usuario puede elegir usar la web "a la antigua" (perfiles locales con sus claves) en este navegador. */
export const modoLocalElegido = () => localStorage.getItem("cvm.modoLocal") === "1";
export function elegirModoLocal(si) { if (si) localStorage.setItem("cvm.modoLocal", "1"); else localStorage.removeItem("cvm.modoLocal"); }
export const activo = () => configurado() && !modoLocalElegido();
export { SERVICIO };

export class ErrorCuenta extends Error {
  constructor(msg, codigo) { super(msg); this.codigo = codigo; }
}

// ---------------------------------------------------------------- sesión
export function sesion() {
  try { return JSON.parse(localStorage.getItem(K_SESION) || "null"); } catch { return null; }
}
function guardarSesion(d) {
  if (!d || !d.access_token) return null;
  const s = {
    access_token: d.access_token, refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600),
    user: d.user ? { id: d.user.id, email: d.user.email } : (sesion() || {}).user,
  };
  localStorage.setItem(K_SESION, JSON.stringify(s));
  return s;
}
export function usuario() { const s = sesion(); return s && s.user; }

async function auth(ruta, cuerpo, token, metodo = "POST") {
  let r;
  try {
    r = await fetch(SERVICIO.supabaseUrl + "/auth/v1" + ruta, {
      method: metodo,
      headers: { apikey: SERVICIO.supabaseAnonKey, "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch { throw new ErrorCuenta("No hay conexión con el servicio. Revisa tu internet.", "red"); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (d.error_description || d.msg || d.message || d.error || "").toString();
    if (/invalid login|invalid_grant|credentials/i.test(m)) throw new ErrorCuenta("Correo o contraseña incorrectos.", "credenciales");
    if (/not confirmed/i.test(m)) throw new ErrorCuenta("Confirma tu correo: te enviamos un enlace al registrarte.", "sin_confirmar");
    if (/already registered|already exists/i.test(m)) throw new ErrorCuenta("Ya existe una cuenta con ese correo. Entra o recupera tu contraseña.", "existe");
    if (r.status === 429) throw new ErrorCuenta("Demasiados intentos. Espera unos minutos.", "limite");
    throw new ErrorCuenta(m || `Error del servicio de cuentas (${r.status}).`, "otro");
  }
  return d;
}

/** Token vigente (lo renueva si vence en menos de 2 minutos). */
export async function token() {
  let s = sesion();
  if (!s) throw new ErrorCuenta("Inicia sesión.", "sesion");
  if (s.expires_at - Date.now() / 1000 < 120) {
    try { s = guardarSesion(await auth("/token?grant_type=refresh_token", { refresh_token: s.refresh_token })); }
    catch { cerrarSesion(); throw new ErrorCuenta("Tu sesión venció. Vuelve a entrar.", "sesion"); }
  }
  return s.access_token;
}

export function cerrarSesion() {
  const s = sesion();
  if (s) fetch(SERVICIO.supabaseUrl + "/auth/v1/logout", { method: "POST", headers: { apikey: SERVICIO.supabaseAnonKey, authorization: "Bearer " + s.access_token } }).catch(() => {});
  localStorage.removeItem(K_SESION);
  sessionStorage.removeItem(K_DEK);
}

/** Registro. Devuelve {sesion} si la cuenta queda lista, o {confirmar: true} si hay que confirmar el correo. */
export async function registrar(email, contrasena) {
  const secreto = await C.secretoAutenticacion(email, contrasena);
  const d = await auth("/signup", { email: email.trim(), password: secreto, options: { email_redirect_to: location.origin + location.pathname } });
  if (d.access_token) return { sesion: guardarSesion(d) };
  return { confirmar: true };
}

export async function entrar(email, contrasena) {
  const secreto = await C.secretoAutenticacion(email, contrasena);
  return guardarSesion(await auth("/token?grant_type=password", { email: email.trim(), password: secreto }));
}

export async function pedirRecuperacion(email) {
  await auth("/recover", { email: email.trim(), redirect_to: location.origin + location.pathname });
}

/** Si la página se abrió desde un enlace de Supabase (confirmación o recuperación), toma la sesión del enlace. */
export function tomarSesionDelEnlace() {
  const h = location.hash.replace(/^#/, "");
  if (!/access_token=/.test(h)) return null;
  const p = new URLSearchParams(h);
  const tipo = p.get("type");
  guardarSesion({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_in: p.get("expires_in"), expires_at: Number(p.get("expires_at")) || undefined });
  history.replaceState(null, "", location.pathname + location.search);
  return tipo || "signup";
}

async function completarUsuario() {
  const s = sesion();
  if (s && !(s.user && s.user.id)) {
    const u = await auth("/user", null, await token(), "GET");
    s.user = { id: u.id, email: u.email };
    localStorage.setItem(K_SESION, JSON.stringify(s));
  }
  return sesion().user;
}

// ---------------------------------------------------------------- perfil cifrado en la nube
async function rest(ruta, opciones = {}) {
  const r = await fetch(SERVICIO.supabaseUrl + "/rest/v1" + ruta, {
    ...opciones,
    headers: { apikey: SERVICIO.supabaseAnonKey, authorization: "Bearer " + (await token()), "content-type": "application/json", ...(opciones.headers || {}) },
  });
  if (!r.ok) throw new ErrorCuenta(`No se pudo ${opciones.method === "POST" ? "guardar" : "leer"} tu perfil (${r.status}).`, "bd");
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export async function leerRegistro() {
  const u = await completarUsuario();
  const filas = await rest(`/perfiles?user_id=eq.${u.id}&select=registro`);
  return filas && filas[0] ? filas[0].registro : null;
}

let pendiente = null, temporizador = null, enCurso = Promise.resolve();
/** Sube el perfil cifrado (agrupa cambios seguidos en una sola escritura). */
export function subirRegistro(registro, inmediato = false) {
  pendiente = registro;
  clearTimeout(temporizador);
  const ejecutar = () => {
    const reg = pendiente; pendiente = null;
    if (!reg) return enCurso;
    enCurso = enCurso.then(async () => {
      const u = await completarUsuario();
      await rest("/perfiles?on_conflict=user_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ user_id: u.id, registro: reg, actualizado: new Date().toISOString() }) });
    }).catch(e => { console.error(e); window.dispatchEvent(new CustomEvent("cvm-error-sync", { detail: e.message })); });
    return enCurso;
  };
  if (inmediato) return ejecutar();
  temporizador = setTimeout(ejecutar, 1500);
  return enCurso;
}
export const hayPendiente = () => !!pendiente;
export const esperarSubida = () => { clearTimeout(temporizador); return subirRegistro(pendiente, true); };

/** Crea el sobre de un perfil nuevo. Devuelve {registroBase, dek, codigo} (el código se muestra una sola vez). */
export async function crearSobre(contrasena) {
  const dek = await C.nuevaLlaveDatos();
  const salPass = C.nuevaSal(), salRec = C.nuevaSal();
  const codigo = C.codigoRecuperacion();
  const registroBase = {
    v: 2, cifrado: true, iter: C.ITERACIONES_PBKDF2,
    salPass, dekPass: await C.envolver(await C.derivarLlave(contrasena, salPass), dek),
    salRec, dekRec: await C.envolver(await C.derivarLlave(C.normalizarCodigo(codigo), salRec), dek),
  };
  return { registroBase, dek, codigo };
}

export async function abrirConContrasena(registro, contrasena) {
  return C.desenvolver(await C.derivarLlave(contrasena, registro.salPass, registro.iter), registro.dekPass);
}
export async function abrirConCodigo(registro, codigo) {
  return C.desenvolver(await C.derivarLlave(C.normalizarCodigo(codigo), registro.salRec, registro.iter), registro.dekRec);
}

/** Cambia la contraseña: vuelve a envolver la llave de datos y actualiza el secreto de autenticación. */
export async function cambiarContrasena(registro, dek, email, nueva) {
  const salPass = C.nuevaSal();
  const nuevoReg = { ...registro, salPass, dekPass: await C.envolver(await C.derivarLlave(nueva, salPass), dek) };
  await subirRegistro(nuevoReg, true);
  await cambiarSecretoAuth(email, nueva);
  return nuevoReg;
}
export async function cambiarSecretoAuth(email, nueva) {
  await auth("/user", { password: await C.secretoAutenticacion(email, nueva) }, await token(), "PUT");
}

/** Genera un código de recuperación nuevo (el anterior deja de servir). */
export async function nuevoCodigo(registro, dek) {
  const codigo = C.codigoRecuperacion(), salRec = C.nuevaSal();
  const nuevoReg = { ...registro, salRec, dekRec: await C.envolver(await C.derivarLlave(C.normalizarCodigo(codigo), salRec), dek) };
  await subirRegistro(nuevoReg, true);
  return { registro: nuevoReg, codigo };
}

// La llave de datos se guarda solo en esta pestaña/sesión del navegador (se borra al cerrarlo).
export async function recordarDEK(dek) { sessionStorage.setItem(K_DEK, await C.exportarLlave(dek)); }
export async function dekRecordada() { const k = sessionStorage.getItem(K_DEK); return k ? C.importarLlave(k) : null; }

// ---------------------------------------------------------------- servidor de CV Match
async function api(ruta, cuerpo, metodo = "POST") {
  let r;
  try {
    r = await fetch(SERVICIO.apiUrl.replace(/\/$/, "") + ruta, {
      method: metodo, headers: { authorization: "Bearer " + (await token()), "content-type": "application/json", "x-idioma": idioma },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch { throw new ErrorCuenta("No hay conexión con el servicio de CV Match.", "red"); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErrorCuenta(d.error || `Error del servicio (${r.status}).`, d.codigo || (r.status === 402 ? "limite" : r.status === 401 ? "sesion" : "otro"));
  return d;
}
export const ia = cuerpo => api("/ia", cuerpo);
export const buscar = consulta => api("/buscar", { consulta });
export const cuenta = () => api("/cuenta", null, "GET");
export const borrarCuenta = () => api("/cuenta/borrar", {});

// ---------------------------------------------------------------- Paddle
let paddleListo = null;
function cargarPaddle(alTerminar) {
  if (paddleListo) return paddleListo;
  paddleListo = new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    s.onload = () => {
      if (SERVICIO.paddleSandbox) window.Paddle.Environment.set("sandbox");
      window.Paddle.Initialize({ token: SERVICIO.paddleToken, eventCallback: e => { if (e && e.name === "checkout.completed") alTerminar && alTerminar(); } });
      ok(window.Paddle);
    };
    s.onerror = () => { paddleListo = null; mal(new ErrorCuenta("No se pudo abrir el pago. Revisa tu conexión o desactiva el bloqueador de anuncios para este sitio.", "paddle")); };
    document.head.appendChild(s);
  });
  return paddleListo;
}

export async function pagarPro(alTerminar) {
  const u = await completarUsuario();
  const P = await cargarPaddle(alTerminar);
  P.Checkout.open({
    items: [{ priceId: SERVICIO.paddlePrecioPro, quantity: 1 }],
    customer: { email: u.email },
    customData: { user_id: u.id },
    settings: { displayMode: "overlay", locale: "es", theme: "light" },
  });
}
