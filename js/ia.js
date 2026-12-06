// Llamadas a la IA directamente desde el navegador, con la clave del propio usuario.
// Proveedores: Claude (Anthropic) y Gemini (Google). El proveedor se deduce del nombre del modelo.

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
];

export const proveedorDe = modelo => (modelo || "").startsWith("gemini") ? "gemini" : "claude";
export const NOMBRE_PROVEEDOR = { claude: "Claude (Anthropic)", gemini: "Gemini (Google)" };

export function tieneClave(perfil, proveedor) {
  return proveedor === "gemini" ? !!perfil.geminiKey : !!perfil.apiKey;
}

/** Modelo barato del proveedor disponible, para tareas simples (leer el CV, extraer una oferta, reparar JSON). */
export function modeloBarato(perfil, preferido) {
  const p = preferido || (perfil.apiKey ? "claude" : "gemini");
  return p === "gemini" ? "gemini-flash-lite-latest" : "claude-haiku-5-5";
}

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
  const proveedor = proveedorDe(o.modelo);
  if (!tieneClave(o.perfil, proveedor)) {
    throw new ErrorIA(`Falta tu clave de ${NOMBRE_PROVEEDOR[proveedor]}. Agrégala en Mi perfil → Claves de IA, o elige modelos del otro proveedor.`, "clave");
  }
  const r = proveedor === "gemini" ? await llamarGemini(o) : await llamarClaude(o);
  const p = PRECIOS[o.modelo] || { in: 2, out: 10 };
  r.costo = r.uso.input_tokens / 1e6 * p.in + r.uso.output_tokens / 1e6 * p.out
    + (r.uso.cache_escritura || 0) / 1e6 * (p.cw ?? p.in) + (r.uso.cache_lectura || 0) / 1e6 * (p.cr ?? p.in)
    + r.uso.busquedas * PRECIO_BUSQUEDA[proveedor];
  if (o.alGastar) o.alGastar(r.costo, r.uso.busquedas);
  return r;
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

export async function llamarJSON(opciones) {
  const r = await llamar({ ...opciones, json: true });
  const json = extraerJSON(r.texto);
  if (json !== null) return { ...r, json };
  // Segundo intento: pedir que repare la salida, con el modelo barato del mismo proveedor.
  const r2 = await llamar({
    ...opciones, herramientas: undefined, contexto: undefined, json: true,
    sistema: "Conviertes texto a JSON válido. Respondes SOLO con el JSON.",
    mensaje: "Devuelve solo el JSON válido contenido en este texto, sin comentarios:\n\n" + r.texto.slice(0, 30000),
    modelo: modeloBarato(opciones.perfil, proveedorDe(opciones.modelo)),
  });
  const j2 = extraerJSON(r2.texto);
  if (j2 === null) throw new ErrorIA("La respuesta de la IA no vino en el formato esperado. Intenta de nuevo.", "formato");
  return { ...r, json: j2 };
}

export function extraerJSON(texto) {
  if (!texto) return null;
  // 1) Bloque ```json ... ``` si existe
  const bloque = texto.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (bloque) { try { return JSON.parse(bloque[1].trim()); } catch { /* sigue */ } }
  // 2) Primer objeto o arreglo que sea JSON válido
  const t = texto.replace(/```(?:json)?/gi, "");
  for (let ini = t.search(/[[{]/); ini >= 0 && ini < t.length; ) {
    const r = jsonDesde(t, ini);
    if (r !== null) return r;
    const sig = t.slice(ini + 1).search(/[[{]/);
    if (sig < 0) break;
    ini = ini + 1 + sig;
  }
  return null;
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
