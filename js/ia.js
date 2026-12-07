// Llamadas a la IA directamente desde el navegador, con la clave del propio usuario.
// Proveedores: Claude (Anthropic) y Gemini (Google). El proveedor se deduce del nombre del modelo.

import * as S from "./servicio.js?v=202612071401";
import { instruccionIdioma } from "./i18n.js?v=202612071401";

/** true si la web corre como servicio (cuentas e IA incluida) y hay sesión iniciada. */
export const modoServicio = () => S.activo() && !!S.sesion();

const URL_CLAUDE = "https://api.anthropic.com/v1/messages";
const URL_GEMINI = "https://generativelanguage.googleapis.com/v1beta";

// Precios por millón de tokens (USD), para estimar el gasto. Gemini: precio de la capa de pago
// (en la capa gratis no se cobra). Búsqueda web: Claude USD 10/1000, Google USD 14/1000.
// cw = escritura en caché de prompts, cr = lectura de caché (Claude).
const PRECIOS = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cw: 0.125, cr: 0.01 },
  "claude-sonnet-5-5": { in: 2, out: 10, cw: 2.5, cr: 0.10 },
  "claude-opus-5-5": { in: 4, out: 20, cw: 5, cr: 0.20 },
  "gemini-flash-lite-latest": { in: 0.10, out: 0.40 },
  "gemini-flash-latest": { in: 0.30, out: 2.50 },
  "gemini-pro-latest": { in: 2, out: 12 },
};
const PRECIO_BUSQUEDA = { claude: 0.010, gemini: 0.014 };

export const MODELOS = [
  { id: "claude-haiku-5-5", proveedor: "claude", nombre: "Claude Haiku 5.5 — rápido y muy barato" },
  { id: "claude-sonnet-5-5", proveedor: "claude", nombre: "Claude Sonnet 5.5 — mejor calidad (recomendado para CVs)" },
  { id: "claude-opus-5-5", proveedor: "claude", nombre: "Claude Opus 5.5 — máxima calidad, más caro" },
  { id: "gemini-flash-lite-latest", proveedor: "gemini", nombre: "Gemini Flash-Lite — el más barato de Google" },
  { id: "gemini-flash-latest", proveedor: "gemini", nombre: "Gemini Flash — rápido, con capa gratis" },
  { id: "gemini-pro-latest", proveedor: "gemini", nombre: "Gemini Pro — mejor calidad de Google (de pago)" },
  { id: "propio", proveedor: "propio", nombre: "Mi propio modelo (Ollama, LM Studio, OpenRouter, Groq…)" },
];

export const proveedorDe = modelo => modelo === "propio" ? "propio" : (modelo || "").startsWith("gemini") ? "gemini" : "claude";
export const NOMBRE_PROVEEDOR = { claude: "Claude (Anthropic)", gemini: "Gemini (Google)", propio: "tu propio modelo" };

export function tieneClave(perfil, proveedor) {
  if (modoServicio()) return true;
  if (proveedor === "propio") return !!(perfil.propioUrl && perfil.propioModelo);
  return proveedor === "gemini" ? !!perfil.geminiKey : !!perfil.apiKey;
}

/** Modelo barato del proveedor disponible, para tareas simples (leer el CV, extraer una oferta, reparar JSON). */
export function modeloBarato(perfil, preferido) {
  const p = preferido || (perfil.apiKey ? "claude" : perfil.geminiKey ? "gemini" : "propio");
  return p === "propio" ? "propio" : p === "gemini" ? "gemini-flash-lite-latest" : "claude-haiku-5-5";
}

/** Proveedores que pueden buscar o leer páginas web por sí mismos (el propio modelo no). */
export const puedeUsarWeb = modelo => modoServicio() || proveedorDe(modelo) !== "propio";

export class ErrorIA extends Error {
  constructor(msg, tipo) { super(msg); this.tipo = tipo; }
}

function errorClaude(estado, cuerpo) {
  const t = (cuerpo && cuerpo.error && cuerpo.error.message) || "";
  if (estado === 401) return new ErrorIA("Tu API key de Anthropic no es válida o fue revocada. Revísala en tu perfil.", "clave");
  if (estado === 403) return new ErrorIA("Tu API key de Anthropic no tiene permiso para esta operación. " + t, "permiso");
  if (estado === 400 && /credit|balance/i.test(t)) return new ErrorIA("Tu cuenta de Anthropic no tiene saldo. Recarga en console.anthropic.com → Billing.", "saldo");
  if (estado === 400 && /web.?search|web.?fetch/i.test(t)) return new ErrorIA("La búsqueda web no está habilitada en tu cuenta de Anthropic. Actívala en console.anthropic.com o usa Gemini para buscar.", "busqueda");
  if (estado === 429) return new ErrorIA("Límite de uso de Anthropic alcanzado. Espera un minuto y vuelve a intentar.", "limite");
  if (estado >= 500) return new ErrorIA("La API de Anthropic no responde en este momento. Intenta de nuevo en unos minutos.", "servidor");
  const e = new ErrorIA(`Error de Anthropic (${estado}): ${t || "desconocido"}`, "otro");
  e.detalle = t;
  return e;
}

// Cómo apagar el "pensamiento" de cada modelo. Algunos modelos no aceptan {type: "disabled"} y piden otro valor
// en el mensaje de error; se aprende de ese mensaje y se recuerda para las siguientes llamadas.
const MODO_THINKING = {};
function thinkingSugerido(detalle) {
  const m = /"thinking"\s*:\s*(\{[^{}]*\})/.exec(detalle || "");
  if (m) { try { return JSON.parse(m[1]); } catch { /* sigue */ } }
  if (/between_tools/.test(detalle || "")) return { type: "between_tools" };
  return null;
}

function errorGemini(estado, cuerpo) {
  const e = (cuerpo && cuerpo.error) || {};
  const t = e.message || "";
  if (estado === 400 && /api key|API_KEY/i.test(t + JSON.stringify(e.details || ""))) return new ErrorIA("Tu clave de Google (Gemini) no es válida. Revísala en tu perfil.", "clave");
  if (estado === 401 || estado === 403) return new ErrorIA("Tu clave de Google no tiene permiso para esta operación. " + t, "clave");
  if (estado === 404) return new ErrorIA("Ese modelo de Gemini no está disponible para tu clave. Elige otro en Mi perfil → Dónde buscar → Modelos de IA.", "modelo");
  if (estado === 429) return new ErrorIA("Llegaste al límite de uso de Gemini (en la capa gratis es por minuto y por día). Espera un poco o activa la facturación en aistudio.google.com.", "limite");
  if (estado >= 500) return new ErrorIA("La API de Google no responde en este momento. Intenta de nuevo en unos minutos.", "servidor");
  return new ErrorIA(`Error de Google (${estado}): ${t || "desconocido"}`, "otro");
}

async function pedir(url, opciones, aError, senal) {
  let resp, datos;
  for (let intento = 0; intento < 3; intento++) {
    try {
      resp = await fetch(url, { ...opciones, signal: senal });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      if (intento === 2) throw new ErrorIA("No hay conexión con la IA. Revisa tu internet.", "red");
      await esperar(2000 * (intento + 1));
      continue;
    }
    datos = await resp.json().catch(() => null);
    if (resp.ok) return datos;
    if ((resp.status === 429 || resp.status === 529 || resp.status === 503 || resp.status >= 500) && intento < 2) {
      await esperar(5000 * (intento + 1));
      continue;
    }
    throw aError(resp.status, datos);
  }
  throw aError(resp ? resp.status : 0, datos);
}

/**
 * Llama a la IA. Devuelve { texto, uso, costo }.
 * opciones: { perfil, modelo, sistema, mensaje, maxTokens, herramientas: ["busqueda"|"fetch"], alGastar, senal, json }
 */
export async function llamar(o) {
  // Las explicaciones al usuario salen en el idioma de la interfaz (el CV, en el de la oferta).
  if (instruccionIdioma() && o.tarea !== "reparar_json") o = { ...o, sistema: (o.sistema || "") + instruccionIdioma() };
  if (modoServicio()) return llamarServicio(o);
  const proveedor = proveedorDe(o.modelo);
  if (!tieneClave(o.perfil, proveedor)) {
    throw new ErrorIA(`Falta tu clave de ${NOMBRE_PROVEEDOR[proveedor]}. Agrégala en Mi perfil → Claves de IA, o elige modelos del otro proveedor.`, "clave");
  }
  const r = proveedor === "propio" ? await llamarPropio(o) : proveedor === "gemini" ? await llamarGemini(o) : await llamarClaude(o);
  const p = proveedor === "propio" ? { in: 0, out: 0 } : (PRECIOS[o.modelo] || { in: 2, out: 10 });
  r.costo = r.uso.input_tokens / 1e6 * p.in + r.uso.output_tokens / 1e6 * p.out
    + (r.uso.cache_escritura || 0) / 1e6 * (p.cw ?? p.in) + (r.uso.cache_lectura || 0) / 1e6 * (p.cr ?? p.in)
    + r.uso.busquedas * (PRECIO_BUSQUEDA[proveedor] || 0);
  if (o.alGastar) o.alGastar(r.costo, r.uso.busquedas);
  return r;
}

// En modo servicio el servidor elige el modelo según la tarea (gratis para datos públicos, de pago para el CV)
// y lleva la cuenta del plan. El usuario no ve claves ni costos.
const TIPO_ERROR_SERVICIO = { limite: "saldo", sesion: "clave", red: "red" };
async function llamarServicio(o) {
  if (!o.tarea) throw new ErrorIA("Falta el tipo de tarea para el servicio.", "otro");
  try {
    const d = await S.ia({ tarea: o.tarea, sistema: o.sistema || "", contexto: o.contexto || "", mensaje: o.mensaje, maxTokens: o.maxTokens || 4000, json: !!o.json });
    if (o.alServicio) o.alServicio(d);
    return { texto: d.texto || "", uso: { input_tokens: 0, output_tokens: 0, busquedas: 0 }, costo: 0, proveedor: d.proveedor, modelo: d.modelo };
  } catch (e) {
    if (e.name === "AbortError" || e instanceof ErrorIA) throw e;
    const err = new ErrorIA(e.message, TIPO_ERROR_SERVICIO[e.codigo] || "otro");
    err.codigo = e.codigo;
    if (e.codigo === "limite") window.dispatchEvent(new CustomEvent("cvm-limite", { detail: e.message }));
    throw err;
  }
}

async function llamarClaude({ perfil, modelo, sistema, contexto, mensaje, maxTokens = 4000, herramientas, senal }) {
  const mensajes = [{ role: "user", content: mensaje }];
  const tools = (herramientas || []).map(h => h === "busqueda"
    ? { type: "web_search_20250305", name: "web_search", max_uses: 5 }
    : { type: "web_fetch_20250910", name: "web_fetch", max_uses: 2, max_content_tokens: 15000 });
  let contenido = [];
  const uso = { input_tokens: 0, output_tokens: 0, busquedas: 0, cache_escritura: 0, cache_lectura: 0 };

  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const cuerpo = { model: modelo, max_tokens: maxTokens, messages: mensajes };
    if (MODO_THINKING[modelo] !== null) cuerpo.thinking = MODO_THINKING[modelo] || { type: "disabled" };
    // El contexto (el CV) va primero y marcado para caché: el análisis y la redacción de la misma
    // oferta lo reutilizan y esa parte se cobra a una fracción del precio.
    if (contexto) cuerpo.system = [{ type: "text", text: contexto, cache_control: { type: "ephemeral" } }, ...(sistema ? [{ type: "text", text: sistema }] : [])];
    else if (sistema) cuerpo.system = sistema;
    if (tools.length) cuerpo.tools = tools;
    const enviar = () => pedir(URL_CLAUDE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": perfil.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify(cuerpo),
    }, errorClaude, senal);
    let datos;
    try {
      datos = await enviar();
    } catch (e) {
      // El modelo no acepta esa forma de apagar el pensamiento: se usa la que indica la API, o se omite.
      if (e.tipo !== "otro" || !/thinking/i.test(e.detalle || "") || !("thinking" in cuerpo)) throw e;
      const sugerido = thinkingSugerido(e.detalle);
      MODO_THINKING[modelo] = sugerido;   // null = no enviar el campo
      if (sugerido) cuerpo.thinking = sugerido; else delete cuerpo.thinking;
      datos = await enviar();
    }
    const u = datos.usage || {};
    uso.input_tokens += u.input_tokens || 0;
    uso.cache_escritura += u.cache_creation_input_tokens || 0;
    uso.cache_lectura += u.cache_read_input_tokens || 0;
    uso.output_tokens += u.output_tokens || 0;
    uso.busquedas += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
    contenido = contenido.concat(datos.content || []);
    if (datos.stop_reason === "pause_turn") { mensajes.push({ role: "assistant", content: datos.content }); continue; }
    if (datos.stop_reason === "refusal") throw new ErrorIA("Claude no pudo procesar esta solicitud.", "rechazo");
    break;
  }
  // Texto final: los bloques de texto después del último resultado de herramienta.
  let ultimo = -1;
  contenido.forEach((b, i) => { if (b.type && b.type.endsWith("_tool_result")) ultimo = i; });
  let texto = contenido.slice(ultimo + 1).filter(b => b.type === "text").map(b => b.text).join("");
  if (!texto.trim()) texto = contenido.filter(b => b.type === "text").map(b => b.text).join("");
  return { texto, uso };
}

async function llamarGemini({ perfil, modelo, sistema, contexto, mensaje, maxTokens = 4000, herramientas, senal, json }) {
  const tools = (herramientas || []).map(h => h === "busqueda" ? { google_search: {} } : { url_context: {} });
  // Los modelos de Gemini "piensan" y esos tokens cuentan dentro del límite de salida: se da margen extra.
  const cuerpo = {
    contents: [{ role: "user", parts: [{ text: mensaje }] }],
    generationConfig: { maxOutputTokens: Math.max(maxTokens * 2, 8192), temperature: 0.4 },
  };
  // Gemini guarda en caché automáticamente el inicio repetido de la solicitud (el CV va primero).
  const sis = [contexto, sistema].filter(Boolean).join("\n\n");
  if (sis) cuerpo.systemInstruction = { parts: [{ text: sis }] };
  if (tools.length) cuerpo.tools = tools;
  else if (json) cuerpo.generationConfig.responseMimeType = "application/json";

  const datos = await pedir(`${URL_GEMINI}/models/${encodeURIComponent(modelo)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": perfil.geminiKey },
    body: JSON.stringify(cuerpo),
  }, errorGemini, senal);

  if (datos.promptFeedback && datos.promptFeedback.blockReason) throw new ErrorIA("Gemini bloqueó esta solicitud (" + datos.promptFeedback.blockReason + ").", "rechazo");
  const cand = (datos.candidates || [])[0] || {};
  if (["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(cand.finishReason)) throw new ErrorIA("Gemini no pudo completar la respuesta (" + cand.finishReason + "). Intenta de nuevo o usa Claude.", "rechazo");
  const texto = ((cand.content && cand.content.parts) || []).filter(p => p.text && !p.thought).map(p => p.text).join("");
  const um = datos.usageMetadata || {};
  const gm = cand.groundingMetadata || {};
  return {
    texto,
    uso: {
      input_tokens: (um.promptTokenCount || 0) + (um.toolUsePromptTokenCount || 0),
      output_tokens: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0),
      busquedas: (gm.webSearchQueries || []).length,
    },
  };
}

// ---------------------------------------------------------------- Mi propio modelo (formato OpenAI)
// Sirve para Ollama, LM Studio, OpenRouter, Groq, DeepSeek, Mistral, OpenAI y cualquier servicio compatible.

function errorPropio(estado, cuerpo, base) {
  const t = (cuerpo && (cuerpo.error && (cuerpo.error.message || cuerpo.error) || cuerpo.message)) || "";
  if (estado === 0) return new ErrorIA(`No se pudo conectar con ${base}. Si es Ollama o LM Studio, revisa que esté abierto y que permita conexiones desde esta página (ver Mi perfil → Claves de IA).`, "red");
  if (estado === 401 || estado === 403) return new ErrorIA("Tu propio modelo rechazó la clave. Revísala en Mi perfil → Claves de IA.", "clave");
  if (estado === 404) return new ErrorIA(`No se encontró el modelo o la dirección (${base}). Revisa el nombre del modelo y que la dirección termine en /v1.`, "modelo");
  if (estado === 429) return new ErrorIA("Tu propio modelo recibió demasiadas solicitudes. Espera un poco.", "limite");
  return new ErrorIA(`Error de tu propio modelo (${estado}): ${typeof t === "string" ? t : JSON.stringify(t)}`, "otro");
}

const SIN_FORMATO_JSON = new Set(); // servicios que rechazaron response_format: no se vuelve a enviar
const baseDe = perfil => (perfil.propioUrl || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");

async function llamarPropio({ perfil, sistema, contexto, mensaje, maxTokens = 4000, herramientas, senal, json }) {
  if (herramientas && herramientas.length) {
    throw new ErrorIA("Tu propio modelo no puede buscar ni abrir páginas web. Para buscar ofertas usa Tavily o las bolsas de empleo; para una oferta, pega su texto.", "busqueda");
  }
  const base = baseDe(perfil);
  const sis = [contexto, sistema].filter(Boolean).join("\n\n");
  const cuerpo = {
    model: perfil.propioModelo, max_tokens: Math.max(maxTokens, 4096), temperature: 0.3, stream: false,
    messages: [...(sis ? [{ role: "system", content: sis }] : []), { role: "user", content: mensaje }],
  };
  if (json && !SIN_FORMATO_JSON.has(base)) cuerpo.response_format = { type: "json_object" };
  const cabeceras = { "content-type": "application/json" };
  if (perfil.propioKey) cabeceras.authorization = "Bearer " + perfil.propioKey;
  if (/openrouter\.ai/.test(base)) { cabeceras["HTTP-Referer"] = location.origin; cabeceras["X-Title"] = "CV Match"; }

  const enviar = async c => {
    let r;
    try { r = await fetch(base + "/chat/completions", { method: "POST", headers: cabeceras, body: JSON.stringify(c), signal: senal }); }
    catch (e) { if (e.name === "AbortError") throw e; throw errorPropio(0, null, base); }
    const d = await r.json().catch(() => null);
    return { r, d };
  };
  let { r, d } = await enviar(cuerpo);
  if (!r.ok && r.status === 400 && cuerpo.response_format) {
    // Algunos servicios no aceptan response_format: se reintenta sin él.
    delete cuerpo.response_format;
    SIN_FORMATO_JSON.add(base);
    ({ r, d } = await enviar(cuerpo));
  }
  if (!r.ok) throw errorPropio(r.status, d, base);
  const msj = ((d && d.choices) || [])[0];
  let texto = (msj && msj.message && (msj.message.content || "")) || "";
  // Modelos que "piensan" en voz alta (Qwen, DeepSeek R1…): se quita esa parte.
  texto = texto.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const u = (d && d.usage) || {};
  return { texto, uso: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0, busquedas: 0 } };
}

export async function probarPropio(perfil) {
  const base = baseDe(perfil);
  const r = await llamarPropio({ perfil, mensaje: "Responde solo: ok", maxTokens: 20 });
  return { base, texto: r.texto };
}

export async function llamarJSON(opciones) {
  // "claves": campos que la respuesta debe traer. Si faltan, casi siempre es una respuesta cortada
  // (de la que solo se pudo leer un pedazo interno): se repite una vez con más espacio.
  const claves = opciones.claves || null;
  const sirve = j => j !== null && typeof j === "object" && (!claves || claves.every(k => k in j));
  const leer = texto => {
    const j = extraerJSON(texto, claves);
    if (j && claves && !sirve(j)) for (const v of Object.values(j)) if (sirve(v)) return v; // {"analisis": {...}}
    return j;
  };
  let r = await llamar({ ...opciones, json: true });
  let json = leer(r.texto);
  if (sirve(json)) return { ...r, json };
  if (claves) {
    r = await llamar({ ...opciones, json: true, maxTokens: Math.min(Math.round((opciones.maxTokens || 4000) * 1.6), 16000) });
    json = leer(r.texto);
    if (sirve(json)) return { ...r, json };
  }
  // Segundo intento: pedir que repare la salida, con el modelo barato del mismo proveedor.
  const r2 = await llamar({
    ...opciones, herramientas: undefined, contexto: undefined, json: true, tarea: "reparar_json",
    sistema: "Conviertes texto a JSON válido. Respondes SOLO con el JSON.",
    mensaje: "Devuelve solo el JSON válido contenido en este texto, sin comentarios:\n\n" + r.texto.slice(0, 30000),
    modelo: proveedorDe(opciones.modelo) === "propio" ? "propio" : modeloBarato(opciones.perfil, proveedorDe(opciones.modelo)),
  });
  const j2 = leer(r2.texto);
  if (!sirve(j2)) throw new ErrorIA("La respuesta de la IA no vino en el formato esperado. Intenta de nuevo.", "formato");
  return { ...r, json: j2 };
}

export function extraerJSON(texto, claves = null) {
  if (!texto) return null;
  const completo = j => !claves || (j && typeof j === "object" && claves.every(k => k in j));
  // 1) Bloque ```json ... ``` si existe
  const bloque = texto.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (bloque) { try { const j = JSON.parse(bloque[1].trim()); if (completo(j)) return j; } catch { /* sigue */ } }
  // 2) Primer objeto o arreglo que sea JSON válido (con las claves pedidas, si se pidieron)
  const t = texto.replace(/```(?:json)?/gi, "");
  let primero = null;
  for (let ini = t.search(/[[{]/); ini >= 0 && ini < t.length; ) {
    const r = jsonDesde(t, ini);
    if (r !== null && completo(r)) return r;
    if (r !== null && primero === null) primero = r;
    const sig = t.slice(ini + 1).search(/[[{]/);
    if (sig < 0) break;
    ini = ini + 1 + sig;
  }
  return primero;
}

function jsonDesde(t, ini) {
  let nivel = 0, enCadena = false, escape = false;
  for (let i = ini; i < t.length; i++) {
    const c = t[i];
    if (enCadena) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') enCadena = false;
      continue;
    }
    if (c === '"') enCadena = true;
    else if (c === "{" || c === "[") nivel++;
    else if (c === "}" || c === "]") {
      nivel--;
      if (nivel === 0) {
        try { return JSON.parse(t.slice(ini, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

/** Prueba la clave de un proveedor. Para Gemini, además dice qué modelos de la lista están disponibles. */
export async function probarClave(perfil, proveedor) {
  if (proveedor === "gemini") {
    const datos = await pedir(`${URL_GEMINI}/models?pageSize=200`, {
      headers: { "x-goog-api-key": perfil.geminiKey },
    }, errorGemini);
    const disponibles = new Set((datos.models || []).map(m => (m.name || "").replace(/^models\//, "")));
    const faltan = MODELOS.filter(m => m.proveedor === "gemini" && !disponibles.has(m.id)).map(m => m.id);
    return { ok: true, faltan };
  }
  await llamar({ perfil, modelo: "claude-haiku-5-5", maxTokens: 10, mensaje: "Responde solo: ok" });
  return { ok: true, faltan: [] };
}

function esperar(ms) { return new Promise(r => setTimeout(r, ms)); }
