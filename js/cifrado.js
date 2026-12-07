// Cifrado de perfiles con contraseña, en el navegador (Web Crypto).
// PBKDF2-SHA256 (600 000 iteraciones) para derivar la llave y AES-GCM de 256 bits para cifrar.
// La contraseña nunca se guarda: si se olvida, los datos solo se recuperan con un respaldo.

const ITERACIONES = 600000;
const enc = new TextEncoder(), dec = new TextDecoder();

const aB64 = buf => { let s = ""; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function nuevaSal() { return aB64(crypto.getRandomValues(new Uint8Array(16))); }

export async function derivarLlave(contrasena, salB64, iteraciones = ITERACIONES) {
  const base = await crypto.subtle.importKey("raw", enc.encode(contrasena), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: deB64(salB64), iterations: iteraciones },
    base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function cifrar(llave, objeto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, llave, enc.encode(JSON.stringify(objeto)));
  return { iv: aB64(iv), datos: aB64(datos) };
}

/** Descifra; lanza error si la contraseña (llave) no es la correcta. */
export async function descifrar(llave, { iv, datos }) {
  try {
    const plano = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv) }, llave, deB64(datos));
    return JSON.parse(dec.decode(plano));
  } catch {
    throw new Error("Contraseña incorrecta.");
  }
}

// La llave derivada se guarda solo durante la sesión del navegador (se borra al cerrarlo),
// para no pedir la contraseña en cada recarga de la página.
export async function exportarLlave(llave) { return aB64(await crypto.subtle.exportKey("raw", llave)); }
export async function importarLlave(b64) {
  return crypto.subtle.importKey("raw", deB64(b64), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}

export const ITERACIONES_PBKDF2 = ITERACIONES;

// ---------------------------------------------------------------- Modo servicio (cuentas en la nube)
// Los datos se cifran con una llave aleatoria (DEK). Esa llave se guarda "envuelta" dos veces:
// con la contraseña del usuario y con su código de recuperación. Así se puede cambiar la contraseña
// o recuperarla con el código sin volver a cifrar todo, y el servidor nunca puede leer los datos.

export async function nuevaLlaveDatos() {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function envolver(kek, dek) {
  const crudo = new Uint8Array(await crypto.subtle.exportKey("raw", dek));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const datos = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, kek, crudo);
  return { iv: aB64(iv), datos: aB64(datos) };
}

export async function desenvolver(kek, sobre) {
  try {
    const crudo = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(sobre.iv) }, kek, deB64(sobre.datos));
    return crypto.subtle.importKey("raw", crudo, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
  } catch {
    throw new Error("Contraseña o código incorrecto.");
  }
}

/** Código de recuperación legible: 6 grupos de 4 caracteres sin letras confundibles (≈120 bits). */
export function codigoRecuperacion() {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(24));
  const s = [...b].map(x => abc[x % abc.length]).join("");
  return s.match(/.{4}/g).join("-");
}
export const normalizarCodigo = c => (c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Lo que se manda a Supabase como "contraseña": derivado de la contraseña real, que nunca sale del navegador. */
export async function secretoAutenticacion(email, contrasena) {
  const base = await crypto.subtle.importKey("raw", enc.encode(contrasena), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("cvmatch-auth|" + email.trim().toLowerCase()), iterations: ITERACIONES }, base, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
}
