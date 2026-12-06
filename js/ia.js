// Llamadas a la API de Claude directamente desde el navegador, con la API key del propio usuario.

const URL_API = "https://api.anthropic.com/v1/messages";

// Precios por millón de tokens (USD). Búsqueda web: USD 10 por cada 1000 búsquedas.
const PRECIOS = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-opus-5-5": { in: 4, out: 20 },
};
const PRECIO_BUSQUEDA = 0.01;

export const MODELOS = [
  { id: "claude-haiku-5-5", nombre: "Claude Haiku 5.5 — rápido y muy barato" },
  { id: "claude-sonnet-5-5", nombre: "Claude Sonnet 5.5 — mejor calidad (recomendado para CVs)" },
  { id: "claude-opus-5-5", nombre: "Claude Opus 5.5 — máxima calidad, más caro" },
];

export class ErrorIA extends Error {
  constructor(msg, tipo) { super(msg); this.tipo = tipo; }
}

function mensajeError(estado, cuerpo) {
  const t = (cuerpo && cuerpo.error && cuerpo.error.message) || "";
  if (estado === 401) return new ErrorIA("La API key no es válida o fue revocada. Revísala en tu perfil.", "clave");
  if (estado === 403) return new ErrorIA("Tu API key no tiene permiso para esta operación. " + t, "permiso");
  if (estado === 400 && /credit|balance/i.test(t)) return new ErrorIA("Tu cuenta de Anthropic no tiene saldo. Recarga en console.anthropic.com → Billing.", "saldo");
  if (estado === 400 && /web.?search|web.?fetch/i.test(t)) return new ErrorIA("La búsqueda web no está habilitada para tu cuenta de Anthropic. Actívala en console.anthropic.com → Settings → Privacy / Web search.", "busqueda");
  if (estado === 429) return new ErrorIA("Límite de uso de la API alcanzado. Espera un minuto y vuelve a intentar.", "limite");
  if (estado >= 500) return new ErrorIA("La API de Anthropic no responde en este momento. Intenta de nuevo en unos minutos.", "servidor");
  return new ErrorIA(`Error de la API (${estado}): ${t || "desconocido"}`, "otro");
}

/**
 * Llama a Claude. Devuelve { texto, contenido, uso, costo }.
 * opciones: { perfil, modelo, sistema, mensaje, maxTokens, herramientas, alGastar }
 */
export async function llamar({ perfil, modelo, sistema, mensaje, maxTokens = 4000, herramientas, alGastar, senal }) {
  if (!perfil.apiKey) throw new ErrorIA("Falta tu API key de Anthropic. Agrégala en tu perfil.", "clave");
  const mensajes = [{ role: "user", content: mensaje }];
  let contenidoTotal = [];
  let uso = { input_tokens: 0, output_tokens: 0, busquedas: 0 };

  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const cuerpo = {
      model: modelo, max_tokens: maxTokens, messages: mensajes,
      thinking: { type: "disabled" },
    };
    if (sistema) cuerpo.system = sistema;
    if (herramientas) cuerpo.tools = herramientas;

    let resp, datos;
    for (let intento = 0; intento < 3; intento++) {
      try {
        resp = await fetch(URL_API, {
          method: "POST", signal: senal,
          headers: {
            "content-type": "application/json",
            "x-api-key": perfil.apiKey,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true",
          },
          body: JSON.stringify(cuerpo),
        });
      } catch (e) {
        if (e.name === "AbortError") throw e;
        if (intento === 2) throw new ErrorIA("No hay conexión con la API de Anthropic. Revisa tu internet.", "red");
        await esperar(2000 * (intento + 1));
        continue;
      }
      datos = await resp.json().catch(() => null);
      if (resp.ok) break;
      if ((resp.status === 429 || resp.status === 529 || resp.status >= 500) && intento < 2) {
        await esperar(4000 * (intento + 1));
        continue;
      }
      throw mensajeError(resp.status, datos);
    }

    const u = datos.usage || {};
    uso.input_tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    uso.output_tokens += u.output_tokens || 0;
    uso.busquedas += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
    contenidoTotal = contenidoTotal.concat(datos.content || []);

    if (datos.stop_reason === "pause_turn") {
      // La búsqueda web hizo una pausa: se continúa la misma respuesta.
      mensajes.push({ role: "assistant", content: datos.content });
      continue;
    }
    if (datos.stop_reason === "refusal") throw new ErrorIA("Claude no pudo procesar esta solicitud.", "rechazo");
    break;
  }

  const p = PRECIOS[modelo] || PRECIOS["claude-sonnet-5-5"];
  const costo = uso.input_tokens / 1e6 * p.in + uso.output_tokens / 1e6 * p.out + uso.busquedas * PRECIO_BUSQUEDA;
  if (alGastar) alGastar(costo, uso.busquedas);

  // Texto final: los bloques de texto después del último resultado de herramienta.
  let ultimoTool = -1;
  contenidoTotal.forEach((b, i) => { if (b.type && b.type.endsWith("_tool_result")) ultimoTool = i; });
  let texto = contenidoTotal.slice(ultimoTool + 1).filter(b => b.type === "text").map(b => b.text).join("");
  if (!texto.trim()) texto = contenidoTotal.filter(b => b.type === "text").map(b => b.text).join("");
  return { texto, contenido: contenidoTotal, uso, costo };
}

export async function llamarJSON(opciones) {
  const r = await llamar(opciones);
  const json = extraerJSON(r.texto);
  if (json === null) {
    // Segundo intento: pedir que repare la salida.
    const r2 = await llamar({
      ...opciones, herramientas: undefined, sistema: "Conviertes texto a JSON válido. Respondes SOLO con el JSON.",
      mensaje: "Devuelve solo el JSON válido contenido en este texto, sin comentarios:\n\n" + r.texto.slice(0, 30000),
      modelo: "claude-haiku-5-5",
    });
    const j2 = extraerJSON(r2.texto);
    if (j2 === null) throw new ErrorIA("La respuesta de Claude no vino en el formato esperado. Intenta de nuevo.", "formato");
    return { ...r, json: j2 };
  }
  return { ...r, json };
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

export async function probarClave(perfil) {
  const r = await llamar({
    perfil, modelo: "claude-haiku-5-5", maxTokens: 10,
    mensaje: "Responde solo: ok",
  });
  return r.texto;
}

export const herramientaBusqueda = (maxUsos = 5) => ({ type: "web_search_20250305", name: "web_search", max_uses: maxUsos });
export const herramientaFetch = () => ({ type: "web_fetch_20250910", name: "web_fetch", max_uses: 2, max_content_tokens: 15000 });

function esperar(ms) { return new Promise(r => setTimeout(r, ms)); }
