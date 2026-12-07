// CV Match — servidor (Cloudflare Worker)
// - Verifica la sesión del usuario (Supabase Auth).
// - Hace de intermediario de IA con las claves del dueño del servicio, eligiendo el proveedor por tarea:
//     datos públicos (ofertas, resultados de búsqueda)  -> APIs gratuitas primero (Gemini gratis, Groq), Claude de respaldo
//     datos del usuario (CV, respuestas, análisis)       -> solo APIs de pago que no entrenan con los datos (Claude, Gemini de pago)
// - Lleva la cuenta de uso por mes y aplica los límites de cada plan.
// - Busca en la web con Tavily (clave del servicio).
// - Recibe los avisos de Paddle (suscripciones) y actualiza el plan del usuario.
//
// Variables (Cloudflare → Workers → Settings → Variables; las claves como "Secret"):
//   SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_ANON_KEY
//   ANTHROPIC_KEY            (obligatoria)
//   GEMINI_KEY_GRATIS        (opcional: clave de Google sin facturación, solo para datos públicos)
//   GEMINI_KEY_PAGO          (opcional: clave de Google con facturación, puede recibir datos del usuario)
//   GROQ_KEY                 (opcional: capa gratis de Groq, solo para datos públicos)
//   TAVILY_KEY               (opcional pero recomendada: búsqueda web barata)
//   PADDLE_WEBHOOK_SECRET    (para validar los avisos de Paddle)
//   ORIGENES                 (ej. "https://baulashift.com,https://www.baulashift.com")

// ---------------------------------------------------------------- planes y límites (por mes)
export const PLANES = {
  gratis: { cv: 2, analisis: 5, busqueda: 40, ia: 200, costoMax: 0.60 },
  pro: { cv: 40, analisis: 100, busqueda: 1500, ia: 4000, costoMax: 6.00 },
};

// Tareas que manda la web. "publica" = no lleva datos personales del usuario.
// "contar": a qué contador del plan suma (además de "ia", que cuenta toda llamada).
export const TAREAS = {
  extraer_oferta:  { publica: true,  contar: null,       web: "fetch" },
  leer_resultados: { publica: true,  contar: null },
  ranking:         { publica: false, contar: null,       ligera: true },
  leer_cv:         { publica: false, contar: null,       ligera: true },
  brechas:         { publica: false, contar: null,       ligera: true },
  top5:            { publica: false, contar: null,       ligera: true, web: "busqueda" },
  cursos:          { publica: false, contar: null,       ligera: true, web: "busqueda" },
  busqueda_web:    { publica: false, contar: "busqueda", ligera: true, web: "busqueda" },
  analisis:        { publica: false, contar: "analisis" },
  diagnostico:     { publica: false, contar: "analisis" },
  cv:              { publica: false, contar: "cv" },
  carta:           { publica: false, contar: null },
  reparar_json:    { publica: false, contar: null,       ligera: true },
};

// Precios por millón de tokens (USD) para medir el gasto de cada usuario.
const PRECIOS = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50 }, "claude-sonnet-5-5": { in: 2, out: 10 },
  "gemini-flash-lite-latest": { in: 0.10, out: 0.40 }, "gemini-flash-latest": { in: 0.30, out: 2.50 },
  "gemini-pro-latest": { in: 2, out: 12 },
};
const PRECIO_BUSQUEDA_IA = { claude: 0.010, gemini_pago: 0.014 };
const PRECIO_TAVILY = 0.008;

/** Cadena de proveedores para una tarea y un plan: se prueba en orden hasta que uno responda. */
export function cadena(tarea, plan, env) {
  const t = TAREAS[tarea];
  const c = [];
  if (t.publica && !t.web) {
    // Datos públicos: lo gratis primero.
    if (env.GEMINI_KEY_GRATIS) c.push({ prov: "gemini_gratis", modelo: "gemini-flash-lite-latest" });
    if (env.GROQ_KEY) c.push({ prov: "groq", modelo: "llama-3.3-70b-versatile" });
    c.push({ prov: "claude", modelo: "claude-haiku-5-5" });
    return c;
  }
  if (t.web === "fetch") {
    // Leer una página: Gemini gratis (url_context) si hay clave, luego Claude (web_fetch).
    if (env.GEMINI_KEY_GRATIS) c.push({ prov: "gemini_gratis", modelo: "gemini-flash-lite-latest" });
    c.push({ prov: "claude", modelo: "claude-haiku-5-5" });
    return c;
  }
  // Datos del usuario: solo proveedores de pago.
  if (t.ligera || plan !== "pro") {
    c.push({ prov: "claude", modelo: "claude-haiku-5-5" });
    if (env.GEMINI_KEY_PAGO) c.push({ prov: "gemini_pago", modelo: "gemini-flash-latest" });
  } else {
    c.push({ prov: "claude", modelo: "claude-sonnet-5-5" });
    if (env.GEMINI_KEY_PAGO) c.push({ prov: "gemini_pago", modelo: "gemini-pro-latest" });
    c.push({ prov: "claude", modelo: "claude-haiku-5-5" });
  }
  return c;
}

// ---------------------------------------------------------------- utilidades HTTP
function cors(env, req) {
  const permitidos = (env.ORIGENES || "").split(",").map(s => s.trim()).filter(Boolean);
  const origen = req.headers.get("Origin") || "";
  const ok = permitidos.includes(origen) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen) && env.PERMITIR_LOCAL === "1";
  return {
    "Access-Control-Allow-Origin": ok ? origen : (permitidos[0] || ""),
    "Access-Control-Allow-Headers": "authorization, content-type, x-idioma",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
const json = (datos, estado, cab) => new Response(JSON.stringify(datos), { status: estado || 200, headers: { "content-type": "application/json", ...(cab || {}) } });
const mesActual = () => new Date().toISOString().slice(0, 7);

class ErrorServicio extends Error {
  constructor(msg, estado, codigo) { super(msg); this.estado = estado; this.codigo = codigo; }
}

// ---------------------------------------------------------------- Supabase
async function sb(env, ruta, opciones = {}) {
  const r = await fetch(env.SUPABASE_URL + ruta, {
    ...opciones,
    headers: { apikey: env.SUPABASE_SERVICE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_KEY, "content-type": "application/json", ...(opciones.headers || {}) },
  });
  if (!r.ok) throw new ErrorServicio(`Base de datos (${r.status}): ${(await r.text()).slice(0, 200)}`, 502, "bd");
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const cacheUsuarios = new Map(); // token -> {usuario, hasta}
async function usuarioDe(req, env) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) throw new ErrorServicio("Inicia sesión para usar el servicio.", 401, "sesion");
  const c = cacheUsuarios.get(token);
  if (c && c.hasta > Date.now()) return c.usuario;
  const r = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY, authorization: "Bearer " + token } });
  if (!r.ok) throw new ErrorServicio("Tu sesión venció. Vuelve a entrar.", 401, "sesion");
  const usuario = await r.json();
  if (cacheUsuarios.size > 5000) cacheUsuarios.clear();
  cacheUsuarios.set(token, { usuario, hasta: Date.now() + 60000 });
  return usuario;
}

async function planDe(env, uid) {
  const filas = await sb(env, `/rest/v1/suscripciones?user_id=eq.${uid}&select=*`);
  const s = filas && filas[0];
  const activo = s && ["active", "trialing", "past_due"].includes(s.estado) && (!s.periodo_fin || Date.parse(s.periodo_fin) > Date.now() - 3 * 864e5);
  return { plan: activo ? "pro" : "gratis", suscripcion: s || null };
}

async function usoDe(env, uid) {
  const filas = await sb(env, `/rest/v1/uso?user_id=eq.${uid}&mes=eq.${mesActual()}&select=*`);
  const u = filas && filas[0];
  return { contadores: (u && u.contadores) || {}, costo: Number((u && u.costo) || 0) };
}

async function sumarUso(env, uid, campo, costo) {
  await sb(env, "/rest/v1/rpc/sumar_uso", { method: "POST", body: JSON.stringify({ p_user: uid, p_mes: mesActual(), p_campo: campo, p_costo: costo }) });
}

function verificarLimites(plan, uso, tarea) {
  const L = PLANES[plan], t = TAREAS[tarea], c = uso.contadores;
  const pro = plan === "pro";
  if (uso.costo >= L.costoMax) throw new ErrorServicio(pro ? "Llegaste al uso justo del mes de tu plan Pro. Se renueva el próximo mes." : "Llegaste al límite del plan gratis este mes. Pásate a Pro para seguir.", 402, "limite");
  if ((c.ia || 0) >= L.ia) throw new ErrorServicio("Llegaste al máximo de consultas de IA del mes en tu plan.", 402, "limite");
  if (t.contar && (c[t.contar] || 0) >= L[t.contar]) {
    const nombre = { cv: "CVs adaptados", analisis: "análisis", busqueda: "búsquedas web" }[t.contar];
    throw new ErrorServicio(`Ya usaste los ${L[t.contar]} ${nombre} de este mes en el plan ${pro ? "Pro" : "gratis"}.${pro ? "" : " Pásate a Pro para tener más."}`, 402, "limite");
  }
}

// ---------------------------------------------------------------- proveedores de IA
class ErrorProveedor extends Error {
  constructor(msg, reintentable) { super(msg); this.reintentable = reintentable; }
}

async function pedir(url, opciones) {
  let r;
  try { r = await fetch(url, opciones); } catch (e) { throw new ErrorProveedor("sin conexión: " + e.message, true); }
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    const msj = (d && (d.error && (d.error.message || d.error) || d.message)) || r.status;
    // 429/5xx/cuota: se pasa al siguiente proveedor de la cadena
    throw new ErrorProveedor(`${r.status}: ${typeof msj === "string" ? msj : JSON.stringify(msj)}`.slice(0, 300), r.status === 429 || r.status >= 500 || r.status === 403 || r.status === 400 && /thinking/i.test(JSON.stringify(d)));
  }
  return d;
}

const MODO_THINKING = {};
async function claude(env, modelo, p) {
  const tools = p.web === "busqueda" ? [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }]
    : p.web === "fetch" ? [{ type: "web_fetch_20250910", name: "web_fetch", max_uses: 2, max_content_tokens: 15000 }] : null;
  const mensajes = [{ role: "user", content: p.mensaje }];
  let contenido = [];
  const uso = { in: 0, out: 0, busquedas: 0 };
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const cuerpo = { model: modelo, max_tokens: p.maxTokens, messages: mensajes };
    const modo = MODO_THINKING[modelo] === undefined ? { type: "disabled" } : MODO_THINKING[modelo];
    if (modo) cuerpo.thinking = modo;
    if (p.contexto) cuerpo.system = [{ type: "text", text: p.contexto, cache_control: { type: "ephemeral" } }, ...(p.sistema ? [{ type: "text", text: p.sistema }] : [])];
    else if (p.sistema) cuerpo.system = p.sistema;
    if (tools) cuerpo.tools = tools;
    const enviar = () => pedir("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2023-06-01" }, body: JSON.stringify(cuerpo),
    });
    let d;
    try { d = await enviar(); }
    catch (e) {
      const m = /"thinking"\s*:\s*(\{[^{}]*\})/.exec(e.message) || (/between_tools/.test(e.message) ? [0, '{"type":"between_tools"}'] : null);
      if (!/thinking/i.test(e.message) || !cuerpo.thinking) throw e;
      MODO_THINKING[modelo] = m ? JSON.parse(m[1]) : null;
      if (MODO_THINKING[modelo]) cuerpo.thinking = MODO_THINKING[modelo]; else delete cuerpo.thinking;
      d = await enviar();
    }
    const u = d.usage || {};
    uso.in += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
    uso.out += u.output_tokens || 0;
    uso.busquedas += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
    contenido = contenido.concat(d.content || []);
    if (d.stop_reason === "pause_turn") { mensajes.push({ role: "assistant", content: d.content }); continue; }
    break;
  }
  let ultimo = -1;
  contenido.forEach((b, i) => { if (b.type && b.type.endsWith("_tool_result")) ultimo = i; });
  let texto = contenido.slice(ultimo + 1).filter(b => b.type === "text").map(b => b.text).join("");
  if (!texto.trim()) texto = contenido.filter(b => b.type === "text").map(b => b.text).join("");
  return { texto, uso };
}

async function gemini(clave, modelo, p) {
  const tools = p.web === "busqueda" ? [{ google_search: {} }] : p.web === "fetch" ? [{ url_context: {} }] : null;
  const cuerpo = {
    contents: [{ role: "user", parts: [{ text: p.mensaje }] }],
    generationConfig: { maxOutputTokens: Math.max(p.maxTokens * 2, 8192), temperature: 0.4 },
  };
  const sis = [p.contexto, p.sistema].filter(Boolean).join("\n\n");
  if (sis) cuerpo.systemInstruction = { parts: [{ text: sis }] };
  if (tools) cuerpo.tools = tools; else if (p.json) cuerpo.generationConfig.responseMimeType = "application/json";
  const d = await pedir(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": clave }, body: JSON.stringify(cuerpo),
  });
  const cand = (d.candidates || [])[0] || {};
  const texto = ((cand.content && cand.content.parts) || []).filter(x => x.text && !x.thought).map(x => x.text).join("");
  if (!texto.trim()) throw new ErrorProveedor("respuesta vacía (" + (cand.finishReason || "?") + ")", true);
  const um = d.usageMetadata || {};
  return { texto, uso: { in: um.promptTokenCount || 0, out: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0), busquedas: ((cand.groundingMetadata || {}).webSearchQueries || []).length } };
}

async function groq(env, modelo, p) {
  const sis = [p.contexto, p.sistema].filter(Boolean).join("\n\n");
  const cuerpo = { model: modelo, max_tokens: Math.min(Math.max(p.maxTokens, 2048), 8192), temperature: 0.3,
    messages: [...(sis ? [{ role: "system", content: sis }] : []), { role: "user", content: p.mensaje }] };
  if (p.json) cuerpo.response_format = { type: "json_object" };
  const d = await pedir("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.GROQ_KEY }, body: JSON.stringify(cuerpo),
  });
  const texto = (((d.choices || [])[0] || {}).message || {}).content || "";
  if (!texto.trim()) throw new ErrorProveedor("respuesta vacía", true);
  return { texto: texto.replace(/<think>[\s\S]*?<\/think>/gi, "").trim(), uso: { in: 0, out: 0, busquedas: 0 } };
}

/** Prueba la cadena de proveedores hasta que uno responda. Devuelve {texto, proveedor, modelo, costo}. */
export async function ejecutarIA(env, tarea, plan, p) {
  const errores = [];
  for (const paso of cadena(tarea, plan, env)) {
    try {
      let r;
      if (paso.prov === "claude") r = await claude(env, paso.modelo, p);
      else if (paso.prov === "gemini_gratis") r = await gemini(env.GEMINI_KEY_GRATIS, paso.modelo, p);
      else if (paso.prov === "gemini_pago") r = await gemini(env.GEMINI_KEY_PAGO, paso.modelo, p);
      else if (paso.prov === "groq") r = await groq(env, paso.modelo, p);
      const gratis = paso.prov === "gemini_gratis" || paso.prov === "groq";
      const precio = PRECIOS[paso.modelo] || { in: 2, out: 10 };
      const costo = gratis ? 0 : r.uso.in / 1e6 * precio.in + r.uso.out / 1e6 * precio.out + r.uso.busquedas * (PRECIO_BUSQUEDA_IA[paso.prov] || 0);
      return { texto: r.texto, proveedor: paso.prov, modelo: paso.modelo, costo };
    } catch (e) {
      errores.push(`${paso.prov}/${paso.modelo}: ${e.message}`);
      if (e instanceof ErrorProveedor && !e.reintentable && paso.prov === "claude") break;
    }
  }
  console.log("Todos los proveedores fallaron", tarea, errores);
  throw new ErrorServicio("La IA no está disponible en este momento. Intenta de nuevo en unos minutos.", 503, "ia");
}

// ---------------------------------------------------------------- rutas
async function rutaIA(req, env) {
  const usuario = await usuarioDe(req, env);
  const p = await req.json();
  if (!TAREAS[p.tarea]) throw new ErrorServicio("Tarea desconocida.", 400, "tarea");
  if (typeof p.mensaje !== "string" || p.mensaje.length > 120000 || (p.contexto || "").length > 80000 || (p.sistema || "").length > 20000) {
    throw new ErrorServicio("Solicitud demasiado grande.", 413, "tamano");
  }
  const { plan } = await planDe(env, usuario.id);
  const uso = await usoDe(env, usuario.id);
  verificarLimites(plan, uso, p.tarea);
  const params = {
    mensaje: p.mensaje, sistema: p.sistema || "", contexto: p.contexto || "", json: !!p.json,
    maxTokens: Math.min(Math.max(Number(p.maxTokens) || 4000, 256), 12000), web: TAREAS[p.tarea].web || null,
  };
  const r = await ejecutarIA(env, p.tarea, plan, params);
  await sumarUso(env, usuario.id, "ia", r.costo);
  const contar = TAREAS[p.tarea].contar;
  if (contar) await sumarUso(env, usuario.id, contar, 0);
  return { texto: r.texto, proveedor: r.proveedor, modelo: r.modelo, plan };
}

async function rutaBuscar(req, env) {
  const usuario = await usuarioDe(req, env);
  const p = await req.json();
  if (!env.TAVILY_KEY) throw new ErrorServicio("Búsqueda no disponible.", 503, "tavily");
  const { plan } = await planDe(env, usuario.id);
  const uso = await usoDe(env, usuario.id);
  verificarLimites(plan, uso, "busqueda_web");
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.TAVILY_KEY },
    body: JSON.stringify({ query: String(p.consulta || "").slice(0, 380), search_depth: "basic", topic: "general", max_results: 10, time_range: "month", include_answer: false, include_raw_content: false }),
  });
  if (!r.ok) throw new ErrorServicio(r.status === 432 || r.status === 433 || r.status === 429 ? "La búsqueda rápida no está disponible ahora." : `Búsqueda (${r.status}).`, 503, "tavily");
  const d = await r.json();
  await sumarUso(env, usuario.id, "busqueda", PRECIO_TAVILY);
  return { resultados: (d.results || []).map(x => ({ titulo: x.title || "", url: x.url || "", contenido: (x.content || "").slice(0, 1200), fecha: x.published_date || "" })) };
}

async function rutaCuenta(req, env) {
  const usuario = await usuarioDe(req, env);
  const { plan, suscripcion } = await planDe(env, usuario.id);
  const uso = await usoDe(env, usuario.id);
  return {
    email: usuario.email, plan, limites: PLANES[plan], uso: uso.contadores, mes: mesActual(),
    suscripcion: suscripcion && { estado: suscripcion.estado, periodo_fin: suscripcion.periodo_fin, url_actualizar_pago: suscripcion.url_actualizar_pago, url_cancelar: suscripcion.url_cancelar },
  };
}

// Paddle: firma "ts=...;h1=..." = HMAC-SHA256(secret, `${ts}:${cuerpo}`)
export async function firmaPaddleValida(cabecera, cuerpo, secreto, ahora = Date.now()) {
  const partes = Object.fromEntries((cabecera || "").split(";").map(x => x.split("=")));
  if (!partes.ts || !partes.h1) return false;
  if (Math.abs(ahora / 1000 - Number(partes.ts)) > 300) return false;
  const llave = await crypto.subtle.importKey("raw", new TextEncoder().encode(secreto), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", llave, new TextEncoder().encode(`${partes.ts}:${cuerpo}`));
  const hex = [...new Uint8Array(firma)].map(b => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== partes.h1.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ partes.h1.charCodeAt(i);
  return dif === 0;
}

async function rutaPaddle(req, env) {
  const cuerpo = await req.text();
  if (!(await firmaPaddleValida(req.headers.get("paddle-signature"), cuerpo, env.PADDLE_WEBHOOK_SECRET))) {
    return json({ error: "firma inválida" }, 401);
  }
  const ev = JSON.parse(cuerpo);
  if (!/^subscription\./.test(ev.event_type || "")) return json({ ok: true, ignorado: ev.event_type });
  const s = ev.data || {};
  const uid = (s.custom_data && s.custom_data.user_id) || "";
  if (!/^[0-9a-f-]{36}$/i.test(uid)) return json({ ok: true, sin_usuario: true });
  const fila = {
    user_id: uid, plan: "pro", estado: s.status, paddle_subscription_id: s.id, paddle_customer_id: s.customer_id,
    url_actualizar_pago: s.management_urls && s.management_urls.update_payment_method || null,
    url_cancelar: s.management_urls && s.management_urls.cancel || null,
    periodo_fin: s.current_billing_period && s.current_billing_period.ends_at || null,
    actualizado: new Date().toISOString(),
  };
  await sb(env, "/rest/v1/suscripciones?on_conflict=user_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(fila) });
  return json({ ok: true });
}

async function rutaBorrarCuenta(req, env) {
  const usuario = await usuarioDe(req, env);
  const { suscripcion } = await planDe(env, usuario.id);
  if (suscripcion && ["active", "trialing", "past_due"].includes(suscripcion.estado)) {
    throw new ErrorServicio("Primero cancela tu suscripción Pro (en Mi plan) y luego borra la cuenta.", 409, "suscripcion");
  }
  // Borrar el usuario borra en cascada su perfil cifrado, su uso y su suscripción.
  const r = await fetch(env.SUPABASE_URL + "/auth/v1/admin/users/" + usuario.id, {
    method: "DELETE", headers: { apikey: env.SUPABASE_SERVICE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_KEY },
  });
  if (!r.ok) throw new ErrorServicio("No se pudo borrar la cuenta. Escríbenos y lo hacemos a mano.", 502, "bd");
  return { ok: true };
}

// Mensajes del servicio en inglés y portugués (el texto original, en español, es la clave).
const MENSAJES = {
  "Inicia sesión para usar el servicio.": ["Sign in to use the service.", "Entre na sua conta para usar o serviço."],
  "Tu sesión venció. Vuelve a entrar.": ["Your session expired. Sign in again.", "Sua sessão expirou. Entre de novo."],
  "Llegaste al uso justo del mes de tu plan Pro. Se renueva el próximo mes.": ["You reached your Pro plan's fair use for this month. It renews next month.", "Você atingiu o uso justo do mês do seu plano Pro. Ele é renovado no próximo mês."],
  "Llegaste al límite del plan gratis este mes. Pásate a Pro para seguir.": ["You reached the free plan's limit this month. Upgrade to Pro to keep going.", "Você atingiu o limite do plano grátis este mês. Mude para o Pro para continuar."],
  "Llegaste al máximo de consultas de IA del mes en tu plan.": ["You reached your plan's maximum AI requests for the month.", "Você atingiu o máximo de consultas de IA do mês no seu plano."],
  "La IA no está disponible en este momento. Intenta de nuevo en unos minutos.": ["AI isn't available right now. Try again in a few minutes.", "A IA não está disponível agora. Tente de novo em alguns minutos."],
  "Tarea desconocida.": ["Unknown task.", "Tarefa desconhecida."],
  "Solicitud demasiado grande.": ["Request too large.", "Solicitação grande demais."],
  "Búsqueda no disponible.": ["Search unavailable.", "Busca indisponível."],
  "La búsqueda rápida no está disponible ahora.": ["Quick search isn't available right now.", "A busca rápida não está disponível agora."],
  "Primero cancela tu suscripción Pro (en Mi plan) y luego borra la cuenta.": ["First cancel your Pro subscription (in My plan), then delete the account.", "Primeiro cancele sua assinatura Pro (em Meu plano) e depois exclua a conta."],
  "No se pudo borrar la cuenta. Escríbenos y lo hacemos a mano.": ["The account couldn't be deleted. Write to us and we'll do it manually.", "Não foi possível excluir a conta. Escreva para nós e fazemos manualmente."],
  "Error interno del servicio.": ["Internal service error.", "Erro interno do serviço."],
  "No encontrado": ["Not found", "Não encontrado"],
};
const NOMBRES_CONTADOR = { "CVs adaptados": ["tailored CVs", "currículos adaptados"], "análisis": ["analyses", "análises"], "búsquedas web": ["web searches", "buscas web"] };
export function traducirMensaje(m, idioma) {
  const i = idioma === "en" ? 0 : idioma === "pt" ? 1 : -1;
  if (i < 0) return m;
  if (MENSAJES[m]) return MENSAJES[m][i];
  const r = /^Ya usaste los (\d+) (.+?) de este mes en el plan (Pro|gratis)\.( Pásate a Pro para tener más\.)?$/.exec(m);
  if (r) {
    const n = (NOMBRES_CONTADOR[r[2]] || [r[2], r[2]])[i];
    const plan = r[3] === "Pro" ? "Pro" : i === 0 ? "free" : "grátis";
    return i === 0 ? `You've used your ${r[1]} ${n} for this month on the ${plan} plan.${r[4] ? " Upgrade to Pro to get more." : ""}`
      : `Você já usou os ${r[1]} ${n} deste mês no plano ${plan}.${r[4] ? " Mude para o Pro para ter mais." : ""}`;
  }
  if (/^Base de datos|^Búsqueda \(/.test(m)) return i === 0 ? "Temporary service error. Try again." : "Erro temporário do serviço. Tente de novo.";
  return m;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const c = cors(env, req);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: c });
    try {
      if (url.pathname === "/paddle/webhook" && req.method === "POST") return await rutaPaddle(req, env);
      if (url.pathname === "/ia" && req.method === "POST") return json(await rutaIA(req, env), 200, c);
      if (url.pathname === "/buscar" && req.method === "POST") return json(await rutaBuscar(req, env), 200, c);
      if (url.pathname === "/cuenta" && req.method === "GET") return json(await rutaCuenta(req, env), 200, c);
      if (url.pathname === "/cuenta/borrar" && req.method === "POST") return json(await rutaBorrarCuenta(req, env), 200, c);
      if (url.pathname === "/salud") return json({ ok: true }, 200, c);
      return json({ error: "No encontrado" }, 404, c);
    } catch (e) {
      const idioma = (req.headers.get("x-idioma") || "es").slice(0, 2);
      if (e instanceof ErrorServicio) return json({ error: traducirMensaje(e.message, idioma), codigo: e.codigo }, e.estado, c);
      console.log("Error", e && e.stack || e);
      return json({ error: traducirMensaje("Error interno del servicio.", idioma) }, 500, c);
    }
  },
};
