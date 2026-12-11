import { CAMPOS, MODALIDADES, REGIONES, areasDe, nombreArea } from "./catalogo.js?v=202612102049";
import * as A from "./almacen.js?v=202612102049";
import { llamar, llamarJSON, probarClave, probarPropio, puedeUsarWeb, MODELOS, ErrorIA, proveedorDe, tieneClave, modeloBarato, NOMBRE_PROVEEDOR, modoServicio } from "./ia.js?v=202612102049";
import * as S from "./servicio.js?v=202612102049";
import { iniciar as iniciarIdioma, locale } from "./i18n.js?v=202612102049";
import * as P from "./prompts.js?v=202612102049";
import { BOLSAS, buscarEnBolsas, buscarEnEmpresas, reconocerPortal, ATS_SOPORTADOS, claveOferta, claveEmpresaPuesto, tituloExcluido, coincideTitulo, ofertaSirve, ubicacionSirve } from "./fuentes.js?v=202612102049";
import { buscarTavily, probarTavily, consultasTavily } from "./tavily.js?v=202612102049";
import { leerArchivoCV, cvHTML, cvDocx, cartaDocx, descargar, nombreSeguro, imprimirCV } from "./documentos.js?v=202612102049";

// ---------------------------------------------------------------- utilidades
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const urlSegura = u => /^https?:\/\//i.test(u || "") ? u : "";
const dinero = n => "US$" + (n || 0).toFixed(n < 1 ? 3 : 2);
const fecha = iso => iso ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) : "";
const app = $("#app");

let perfil = null;     // perfil activo (objeto completo)
let ocupado = false;   // hay una operación larga en curso
let cancelador = null; // AbortController de la operación en curso

function aviso(texto, tipo = "ok") {
  const a = $("#aviso");
  a.textContent = texto;
  a.className = "aviso " + tipo;
  a.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { a.hidden = true; }, tipo === "error" ? 9000 : 4000);
}

function guardar() { if (perfil) A.guardarPerfil(perfil); pintarCuenta(); }

function gastar(costo, busquedas) {
  perfil.gasto.usd += costo;
  perfil.gasto.llamadas += 1;
  perfil.gasto.busquedas += busquedas || 0;
  guardar();
}

function textoHechos() {
  return (perfil.hechos || []).map(h => `- ${h.requisito}: ${h.respuesta || ""} (tiene: ${h.tiene})`).join("\n");
}

function manejarError(e) {
  if (e && e.name === "AbortError") { aviso("Operación cancelada.", "info"); return; }
  console.error(e);
  if (e && e.codigo === "limite") { aviso(e.message + " Mira tu uso en «Mi plan».", "error"); return; }
  if (e && e.codigo === "sesion") { aviso(e.message, "error"); salirCuenta(); return; }
  aviso(e instanceof ErrorIA ? e.message : "Ocurrió un error: " + (e.message || e), "error");
}

// ---------------------------------------------------------------- enrutador
const VISTAS = { inicio: vistaInicio, asistente: vistaAsistente, buscar: vistaBuscar, adaptar: vistaAdaptar, historial: vistaHistorial, perfil: vistaPerfil, mejorar: vistaMejorar, capacitacion: vistaCapacitacion, plan: vistaPlan };

function ir(ruta) { location.hash = "#/" + ruta; }

function enrutar() {
  if (ocupado && cancelador) { cancelador.abort(); }
  const [vista, param] = location.hash.replace(/^#\/?/, "").split("/");
  // En modo servicio solo cuenta el perfil de la cuenta (los perfiles locales quedan guardados para el modo sin cuenta).
  const id = S.activo() && A.perfilActivo() !== A.ID_NUBE ? null : A.perfilActivo();
  perfil = id ? A.cargarPerfil(id) : null;
  if (id && !perfil) A.cerrarPerfil();
  let v = VISTAS[vista] ? vista : (perfil ? "buscar" : "inicio");
  if (!perfil && v !== "inicio" && v !== "asistente") v = "inicio";
  if (perfil && !perfil.cvTexto && v !== "asistente" && v !== "inicio") v = "asistente";
  if (v === "plan" && !modoServicio()) v = "buscar";
  $("#nav").hidden = !perfil || v === "asistente";
  $("#nav-plan").hidden = !modoServicio();
  $$("#nav a").forEach(a => a.classList.toggle("activo", a.dataset.vista === v));
  pintarCuenta();
  window.scrollTo(0, 0);
  VISTAS[v](param ? decodeURIComponent(param) : undefined);
}
window.addEventListener("hashchange", enrutar);

function pintarCuenta() {
  const c = $("#cuenta");
  if (!perfil) { c.innerHTML = ""; return; }
  if (perfil.id === A.ID_NUBE) {
    const pro = cuentaCache && cuentaCache.plan === "pro";
    c.innerHTML = `<a class="gasto" href="#/plan" title="Tu plan y tu uso de este mes">${pro ? "Pro" : "Plan gratis"}</a>
      <button class="boton-perfil" id="cambiar-perfil" title="Cerrar sesión">${esc((S.usuario() || {}).email || perfil.alias || "Mi cuenta")} · Salir</button>`;
    $("#cambiar-perfil").onclick = () => salirCuenta();
    return;
  }
  c.innerHTML = `<span class="gasto" title="Gasto estimado en la IA con este perfil (Claude y Gemini)">${dinero(perfil.gasto.usd)}</span>
    <button class="boton-perfil" id="cambiar-perfil" title="${A.estaProtegido(perfil.id) ? "Cerrar sesión (se pedirá la contraseña para volver a entrar)" : "Cambiar de perfil"}">${A.estaProtegido(perfil.id) ? "🔒 " : ""}${esc(perfil.alias || perfil.nombre || "Perfil")} · Salir</button>`;
  $("#cambiar-perfil").onclick = () => { A.bloquear(perfil.id); A.cerrarPerfil(); ir("inicio"); };
}

// ---------------------------------------------------------------- inicio
function vistaInicio() {
  if (S.activo()) return vistaInicioServicio();
  const perfiles = A.listarPerfiles();
  app.innerHTML = `
  <section class="portada">
    <h1>Encuentra empleos que encajan contigo y adapta tu CV a cada uno</h1>
    <p class="entrada">CV Match busca ofertas remotas e internacionales para tu perfil, te dice qué tan bien encajas en cada una y
      te arma un CV adaptado a la oferta, <strong>sin inventar nada</strong>: lo que tu CV no dice, te lo pregunta.</p>
  </section>
  <section class="tarjeta">
    <h2>${perfiles.length ? "Elige tu perfil" : "Empieza creando tu perfil"}</h2>
    ${perfiles.length ? `<ul class="lista-perfiles">${perfiles.map(p => `
      <li><button class="perfil-item" data-id="${esc(p.id)}"><strong>${A.estaProtegido(p.id) ? "🔒 " : ""}${esc(p.alias)}</strong>
        <span>${esc((CAMPOS[p.campo] || {}).nombre || "Sin campo elegido")}</span></button></li>`).join("")}</ul>` : ""}
    <form id="login" class="login" hidden autocomplete="on">
      <h3>Entrar</h3>
      <label class="campo"><span>Usuario</span><input id="login-usuario" name="username" autocomplete="username" readonly></label>
      <label class="campo"><span>Contraseña</span><input id="login-clave" name="password" type="password" autocomplete="current-password"></label>
      <div class="acciones"><button class="primario" type="submit" id="login-entrar">Entrar</button>
        <button class="secundario" type="button" id="login-cancelar">Cancelar</button>
        <button class="mini" type="button" id="login-olvide">Olvidé mi contraseña</button></div>
      <p class="nota" id="login-estado"></p>
    </form>
    <form id="imp-clave" class="login" hidden>
      <h3>Este respaldo tiene contraseña</h3>
      <label class="campo"><span>Contraseña del respaldo</span><input id="imp-pass" type="password" autocomplete="current-password"></label>
      <div class="acciones"><button class="primario" type="submit">Importar</button><button class="secundario" type="button" id="imp-cancelar">Cancelar</button></div>
      <p class="nota" id="imp-estado"></p>
    </form>
    <div class="acciones">
      <button class="primario" id="nuevo">Crear perfil nuevo</button>
      <label class="boton secundario">Importar respaldo<input type="file" id="importar" accept=".json" hidden></label>
    </div>
  </section>
  <section class="pasos-info">
    <div><h3>1. Tu clave de IA</h3><p>Usas tu propia clave de Claude (Anthropic) o de Gemini (Google), o las dos. Pagas solo lo que usas: buscar ofertas cuesta centavos y adaptar un CV, unos 10 a 20 centavos de dólar. Gemini tiene una capa gratis con límites.</p></div>
    <div><h3>2. Tu CV y tus áreas</h3><p>Subes tu CV en PDF o Word y eliges las áreas de trabajo y los países o modalidades que te interesan.</p></div>
    <div><h3>3. Buscar y adaptar</h3><p>Buscas ofertas en la web y en bolsas de empleo remoto, y generas un CV en Word o PDF para cada postulación.</p></div>
  </section>
  ${S.configurado() ? `<p class="nota"><button class="mini" id="volver-cuenta">Volver a entrar con una cuenta de CV Match</button></p>` : ""}
  <section class="nota-privacidad">
    <h3>Privacidad</h3>
    <p>En este modo no hay cuentas ni servidor: tus perfiles, tu CV y tus claves se guardan solo en este navegador. Si usas una computadora compartida, protege tu perfil con usuario y contraseña: así tus datos y claves quedan cifrados. Para usar tu perfil en otra computadora, expórtalo desde «Mi perfil» e impórtalo allá.</p>
  </section>`;
  let elegido = null;
  if ($("#volver-cuenta")) $("#volver-cuenta").onclick = () => { S.elegirModoLocal(false); A.cerrarPerfil(); location.reload(); };
  const entrar = id => { A.activarPerfil(id); ir("buscar"); };
  $$(".perfil-item").forEach(b => b.onclick = () => {
    const id = b.dataset.id;
    if (A.estaAbierto(id)) return entrar(id);
    elegido = id;
    $("#login").hidden = false;
    $("#login-usuario").value = (perfiles.find(x => x.id === id) || {}).alias || "";
    $("#login-estado").textContent = "";
    $("#login-clave").value = "";
    $("#login-clave").focus();
  });
  $("#login").onsubmit = async ev => {
    ev.preventDefault();
    const est = $("#login-estado");
    est.textContent = "Verificando…"; est.className = "nota";
    $("#login-entrar").disabled = true;
    try { await A.desbloquear(elegido, $("#login-clave").value); entrar(elegido); }
    catch (e) { est.textContent = e.message; est.className = "nota error"; $("#login-clave").select(); }
    finally { $("#login-entrar").disabled = false; }
  };
  $("#login-cancelar").onclick = () => { $("#login").hidden = true; elegido = null; };
  $("#login-olvide").onclick = () => {
    $("#login-estado").innerHTML = `La contraseña no se guarda en ningún lado, así que no se puede recuperar. Si tienes un respaldo exportado, puedes
      eliminar este perfil e importar el respaldo (que usa la contraseña con la que se exportó). <button class="peligro" type="button" id="login-borrar">Eliminar este perfil</button>`;
    $("#login-borrar").onclick = () => {
      if (!confirm(`¿Eliminar el perfil «${$("#login-usuario").value}» de este navegador? No se puede deshacer.`)) return;
      A.borrarPerfil(elegido); vistaInicio();
    };
  };
  $("#nuevo").onclick = () => { A.cerrarPerfil(); ir("asistente"); };
  const importar = async (texto, clave) => {
    const p = await A.importarPerfil(texto, clave);
    A.activarPerfil(p.id);
    aviso("Perfil importado.");
    ir(p.apiKey || p.geminiKey ? "buscar" : "perfil");
  };
  $("#importar").onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    const texto = await f.text();
    e.target.value = "";
    if (A.respaldoCifrado(texto)) {
      $("#imp-clave").hidden = false; $("#imp-pass").value = ""; $("#imp-pass").focus();
      $("#imp-clave").onsubmit = async ev => {
        ev.preventDefault();
        try { await importar(texto, $("#imp-pass").value); }
        catch (err) { $("#imp-estado").textContent = err.message; $("#imp-estado").className = "nota error"; }
      };
      $("#imp-cancelar").onclick = () => { $("#imp-clave").hidden = true; };
      return;
    }
    try { await importar(texto); } catch (err) { aviso(err.message, "error"); }
  };
}

// ---------------------------------------------------------------- asistente (crear y editar perfil)
const PASOS = ["Claves de IA", "Tu CV", "Tus datos", "Áreas de trabajo", "Dónde buscar"];
const nombrePaso = (n, i) => i === 0 && modoServicio() ? "Tu plan" : n;

function vistaAsistente() {
  // Una cuenta nueva ya tiene perfil (vacío): se trata como creación hasta que tenga CV.
  const editando = !!perfil && (perfil.id !== A.ID_NUBE || !!perfil.cvTexto);
  const b = perfil ? structuredClone(perfil) : A.perfilVacio();
  pintarAsistente(b, perfil && perfil.id === A.ID_NUBE && !editando ? 1 : 0, editando);
}

function vistaPerfil() { pintarAsistente(structuredClone(perfil), 0, true); }

function pintarAsistente(b, paso, editando) {
  app.innerHTML = `
  <section class="tarjeta asistente">
    <div class="asistente-cab">
      <h1>${editando ? "Mi perfil" : "Crear perfil"}</h1>
      <ol class="pasos">${PASOS.map((n, i) => `<li class="${i === paso ? "actual" : i < paso ? "hecho" : ""}">
        <button data-paso="${i}" ${!editando && i > paso ? "disabled" : ""}>${i + 1}. ${nombrePaso(n, i)}</button></li>`).join("")}</ol>
    </div>
    <div id="paso-cuerpo"></div>
    <div class="acciones asistente-pie">
      ${paso > 0 ? `<button class="secundario" id="atras">← Atrás</button>` : (editando ? "" : `<button class="secundario" id="cancelar">Cancelar</button>`)}
      <span class="espacio"></span>
      ${editando ? `<button class="primario" id="guardar-todo">Guardar cambios</button>` : ""}
      ${paso < PASOS.length - 1 ? `<button class="${editando ? "secundario" : "primario"}" id="siguiente">Siguiente →</button>`
        : (editando ? "" : `<button class="primario" id="terminar">Guardar y empezar</button>`)}
    </div>
  </section>
  ${editando ? (b.id === A.ID_NUBE ? seccionCuentaNube() : seccionCuenta()) : ""}`;

  const cuerpo = $("#paso-cuerpo");
  [pasoClave, pasoCV, pasoDatos, pasoAreas, pasoDonde][paso](cuerpo, b);

  const validar = () => {
    const err = validarPaso(paso, b);
    if (err) { aviso(err, "error"); return false; }
    return true;
  };
  $$(".pasos button").forEach(x => x.onclick = () => { if (editando || validar()) pintarAsistente(b, +x.dataset.paso, editando); });
  if ($("#atras")) $("#atras").onclick = () => pintarAsistente(b, paso - 1, editando);
  if ($("#cancelar")) $("#cancelar").onclick = () => b.id === A.ID_NUBE ? salirCuenta() : ir("inicio");
  if ($("#siguiente")) $("#siguiente").onclick = () => { if (validar()) pintarAsistente(b, paso + 1, editando); };
  const finalizar = async () => {
    for (let i = 0; i < PASOS.length; i++) {
      const err = validarPaso(i, b);
      if (err) { aviso(err, "error"); pintarAsistente(b, i, editando); return; }
    }
    if (!b.alias) b.alias = (b.nombre || "Mi perfil").split(" ")[0];
    ajustarModelos(b);
    const contrasena = b._contrasena;
    delete b._contrasena; delete b._contrasena2;
    perfil = b;
    if (contrasena && !editando) {
      aviso("Cifrando tu perfil…", "info");
      await A.ponerContrasena(perfil, contrasena);
    } else if (!A.guardarPerfil(perfil)) return;
    A.activarPerfil(perfil.id);
    aviso(editando ? "Perfil guardado." : "¡Listo! Ya puedes buscar ofertas.");
    if (editando) enrutar(); else ir("buscar");
  };
  if ($("#terminar")) $("#terminar").onclick = finalizar;
  if ($("#guardar-todo")) $("#guardar-todo").onclick = finalizar;
  if (editando) (b.id === A.ID_NUBE ? conectarCuentaNube : conectarCuenta)();
}

function validarPaso(paso, b) {
  if (paso === 0 && modoServicio()) return "";
  if (paso === 0 && !b.apiKey && !b.geminiKey && !tieneClave(b, "propio")) return "Configura al menos una IA: la clave de Anthropic (Claude), la de Google (Gemini) o tu propio modelo.";
  if (paso === 0 && b.apiKey && !/^sk-ant-/.test(b.apiKey)) return "La clave de Anthropic debe empezar con sk-ant-.";
  if (paso === 0 && b.geminiKey && b.geminiKey.length < 30) return "La clave de Google parece incompleta.";
  if (paso === 0 && b.tavilyKey && !/^tvly-/.test(b.tavilyKey)) return "La clave de Tavily debe empezar con tvly-.";
  if (paso === 1 && (b.cvTexto || "").trim().length < 200) return "Sube tu CV o pega su texto (parece demasiado corto).";
  if (paso === 2 && !(b.nombre || "").trim()) return "Escribe tu nombre completo.";
  if (paso === 2 && !(b.pais || "").trim()) return "Indica el país donde vives: se usa para saber a qué ofertas puedes aplicar.";
  if (paso === 2 && b._contrasena && b._contrasena.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (paso === 2 && (b._contrasena || "") !== (b._contrasena2 || "")) return "Las contraseñas no coinciden.";
  if (paso === 2 && b.alias && b.id !== A.ID_NUBE && A.listarPerfiles().some(x => x.id !== b.id && (x.alias || "").toLowerCase() === b.alias.trim().toLowerCase())) return "Ya existe un perfil con ese usuario en este navegador. Elige otro.";
  if (paso === 3 && !(b.areas.length || b.areasPropias.length)) return "Elige al menos un área de trabajo.";
  if (paso === 4 && !(b.modalidades || []).length) return "Elige al menos una modalidad.";
  return "";
}

function campoTexto(id, rotulo, valor, o = {}) {
  return `<label class="campo"><span>${rotulo}</span>
    <input id="${id}" type="${o.tipo || "text"}" value="${esc(valor)}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""} ${o.lista ? `list="${o.lista}"` : ""} autocomplete="${o.auto || "off"}">
    ${o.ayuda ? `<small>${o.ayuda}</small>` : ""}</label>`;
}

function pasoClave(c, b) {
  if (modoServicio()) {
    c.innerHTML = `
    <h2>Tu plan</h2>
    <p>Con tu cuenta, la IA ya viene incluida: no necesitas claves ni pagar por uso. CV Match usa servicios gratuitos para leer ofertas públicas
      y modelos de pago que <strong>no entrenan con tus datos</strong> para todo lo que lleva tu CV.</p>
    <p>${cuentaCache && cuentaCache.plan === "pro" ? "Tienes el plan <strong>Pro</strong>." : `Estás en el plan <strong>gratis</strong>. Cuando quieras más CVs adaptados y análisis al mes, pásate a Pro (${esc(S.SERVICIO.precioProTexto)}).`}
      Mira tu uso en <a href="#/plan">Mi plan</a>.</p>`;
    return;
  }
  c.innerHTML = `
    <h2>Tus claves de IA</h2>
    <p>CV Match funciona con <strong>tu propia clave</strong> de Claude o de Gemini, o con <strong>tu propio modelo</strong> (gratis, por ejemplo Ollama en tu PC). Así pagas solo lo que usas, o nada, y nadie más ve tus datos. Puedes combinarlos: por ejemplo, buscar ofertas con tu propio modelo o con Gemini y escribir el CV con Claude.</p>
    <div class="dos-col">
      <div class="bloque-clave">
        <h3>Claude (Anthropic) <small>— recomendado para escribir el CV</small></h3>
        <ol class="instrucciones">
          <li>Entra a <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a> y crea una cuenta.</li>
          <li>En <strong>Billing</strong>, carga saldo (con USD 5 alcanza para mucho).</li>
          <li>En <strong>API Keys</strong>, pulsa <em>Create Key</em> y copia la clave.</li>
        </ol>
        ${campoTexto("clave", "Clave de Anthropic", b.apiKey, { tipo: "password", ph: "sk-ant-..." })}
        <div class="acciones"><button class="secundario" id="probar-claude">Probar</button><span id="res-claude" class="nota"></span></div>
      </div>
      <div class="bloque-clave">
        <h3>Gemini (Google) <small>— tiene capa gratis</small></h3>
        <ol class="instrucciones">
          <li>Entra a <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> con tu cuenta de Google.</li>
          <li>Pulsa <strong>Create API key</strong> y cópiala.</li>
          <li>Opcional: activa la facturación para límites más altos y modelos Pro.</li>
        </ol>
        ${campoTexto("clave-gemini", "Clave de Google", b.geminiKey, { tipo: "password", ph: "AIza..." })}
        <div class="acciones"><button class="secundario" id="probar-gemini">Probar</button><span id="res-gemini" class="nota"></span></div>
      </div>
    </div>
    <details class="bloque-clave" ${b.propioUrl ? "open" : ""}>
      <summary><strong>Mi propio modelo</strong> <small>— opcional: Ollama o LM Studio en tu PC, OpenRouter, Groq u otro compatible con OpenAI</small></summary>
      <p class="nota">Úsalo para no pagar a Claude ni a Google. Con Ollama o LM Studio tu CV no sale de tu computadora. Estos modelos no buscan en
        internet: para buscar ofertas agrega Tavily (abajo, gratis) o usa las bolsas de empleo, y para adaptar un CV pega el texto de la oferta.
        Los modelos que caben en una laptop escriben CVs con menos cuidado: revísalos antes de enviarlos.</p>
      <div class="rejilla">
        <label class="campo"><span>Servicio</span><select id="propio-tipo">
          ${Object.entries(PRESETS_PROPIO).map(([k, v]) => `<option value="${k}" ${presetDe(b) === k ? "selected" : ""}>${v.nombre}</option>`).join("")}</select></label>
        ${campoTexto("propio-url", "Dirección (termina en /v1)", b.propioUrl, { ph: "http://localhost:11434/v1" })}
        ${campoTexto("propio-modelo", "Nombre del modelo", b.propioModelo, { ph: "qwen3:14b" })}
        ${campoTexto("propio-clave", "Clave (si el servicio la pide)", b.propioKey, { tipo: "password", ph: "vacío para Ollama y LM Studio" })}
      </div>
      <div id="propio-ayuda" class="nota"></div>
      <div class="acciones"><button class="secundario" id="probar-propio">Probar</button><span id="res-propio" class="nota"></span></div>
    </details>
    <div class="bloque-clave">
      <h3>Tavily <small>— opcional: abarata la búsqueda de ofertas</small></h3>
      <p class="nota">Buscador web para IA con 1000 búsquedas gratis al mes. Si lo agregas, CV Match busca las ofertas con Tavily y
        la IA solo lee los resultados, lo que cuesta mucho menos que la búsqueda web de Claude o Gemini. Si Tavily falla o se acaba
        el cupo, se usa la búsqueda de la IA.</p>
      <ol class="instrucciones"><li>Crea una cuenta gratis en <a href="https://app.tavily.com" target="_blank" rel="noopener">app.tavily.com</a> y copia tu API key.</li></ol>
      ${campoTexto("clave-tavily", "Clave de Tavily", b.tavilyKey, { tipo: "password", ph: "tvly-..." })}
      <div class="acciones"><button class="secundario" id="probar-tavily">Probar</button><span id="res-tavily" class="nota"></span></div>
    </div>
    <p class="aviso-privacidad">Importante: en la <strong>capa gratis de Gemini</strong>, Google puede usar lo que envías (incluido tu CV) para mejorar sus productos y personas pueden revisarlo. Si te preocupa, activa la facturación en Google AI Studio o usa Claude, que no entrena con los datos de su API.</p>
    <label class="check"><input type="checkbox" id="recordar" ${b.recordarClave ? "checked" : ""}>
      Recordar las claves en este navegador <small>(desmárcalo en computadoras compartidas: se borrarán al cerrar el navegador)</small></label>`;
  $("#clave").oninput = e => { b.apiKey = e.target.value.trim(); ajustarModelos(b); };
  $("#clave-gemini").oninput = e => { b.geminiKey = e.target.value.trim(); ajustarModelos(b); };
  $("#recordar").onchange = e => { b.recordarClave = e.target.checked; };
  $("#clave-tavily").oninput = e => { b.tavilyKey = e.target.value.trim(); };
  const ayudaPropio = () => { $("#propio-ayuda").innerHTML = (PRESETS_PROPIO[$("#propio-tipo").value] || PRESETS_PROPIO.otro).ayuda(); };
  ayudaPropio();
  $("#propio-tipo").onchange = e => {
    const pr = PRESETS_PROPIO[e.target.value];
    if (pr.url) { $("#propio-url").value = b.propioUrl = pr.url; }
    if (pr.modelo && !b.propioModelo) { $("#propio-modelo").value = b.propioModelo = pr.modelo; }
    ayudaPropio(); ajustarModelos(b);
  };
  $("#propio-url").oninput = e => { b.propioUrl = e.target.value.trim(); ajustarModelos(b); };
  $("#propio-modelo").oninput = e => { b.propioModelo = e.target.value.trim(); ajustarModelos(b); };
  $("#propio-clave").oninput = e => { b.propioKey = e.target.value.trim(); };
  $("#probar-propio").onclick = async () => {
    const r = $("#res-propio");
    if (!tieneClave(b, "propio")) { r.textContent = "Escribe la dirección y el nombre del modelo."; r.className = "nota error"; return; }
    r.textContent = "Probando… (un modelo local puede tardar en cargar la primera vez)"; r.className = "nota";
    try { const x = await probarPropio(b); r.textContent = `✓ Responde: «${x.texto.slice(0, 40)}»`; r.className = "nota ok"; }
    catch (e) { r.textContent = e.message; r.className = "nota error"; }
  };
  $("#probar-tavily").onclick = async () => {
    const r = $("#res-tavily");
    if (!b.tavilyKey) { r.textContent = "Pega primero la clave."; r.className = "nota error"; return; }
    r.textContent = "Probando…"; r.className = "nota";
    try { await probarTavily(b.tavilyKey); r.textContent = "✓ La clave funciona (usó 1 búsqueda de tu cupo)."; r.className = "nota ok"; }
    catch (e) { r.textContent = e.message; r.className = "nota error"; }
  };
  const probar = async (prov, salida) => {
    const r = $(salida);
    if (!tieneClave(b, prov)) { r.textContent = "Pega primero la clave."; r.className = "nota error"; return; }
    r.textContent = "Probando…"; r.className = "nota";
    try {
      const res = await probarClave(b, prov);
      r.textContent = "✓ La clave funciona." + (res.faltan.length ? ` (No disponible con tu clave: ${res.faltan.join(", ")})` : "");
      r.className = "nota ok";
    } catch (e) { r.textContent = e.message; r.className = "nota error"; }
  };
  $("#probar-claude").onclick = () => probar("claude", "#res-claude");
  $("#probar-gemini").onclick = () => probar("gemini", "#res-gemini");
}

// Si un modelo elegido es de un proveedor sin clave, lo cambia por uno de un proveedor configurado.
function ajustarModelos(b) {
  const alterno = tipo => b.apiKey ? (tipo === "busqueda" ? "claude-haiku-5-5" : "claude-sonnet-5-5")
    : b.geminiKey ? "gemini-flash-latest" : tieneClave(b, "propio") ? "propio" : b[tipo === "busqueda" ? "modeloBusqueda" : "modeloRedaccion"];
  if (!tieneClave(b, proveedorDe(b.modeloBusqueda))) b.modeloBusqueda = alterno("busqueda");
  if (!tieneClave(b, proveedorDe(b.modeloRedaccion))) b.modeloRedaccion = alterno("redaccion");
}

const ORIGEN = location.origin;
const PRESETS_PROPIO = {
  ollama: { nombre: "Ollama (en esta computadora)", url: "http://localhost:11434/v1", modelo: "qwen3:14b", ayuda: () => `
    <ol class="instrucciones">
      <li>Instala Ollama desde <a href="https://ollama.com/download" target="_blank" rel="noopener">ollama.com</a> y descarga un modelo. En PowerShell:
        <code>ollama pull qwen3:14b</code> (con 16 GB de RAM o una GPU de 8 GB o más; si tu equipo es más modesto, <code>qwen3:8b</code>).</li>
      <li>Permite que esta página le hable a Ollama. En PowerShell: <code>setx OLLAMA_ORIGINS "${esc(ORIGEN)}"</code></li>
      <li>Cierra Ollama desde el ícono junto al reloj y ábrelo de nuevo.</li>
      <li>Pulsa <b>Probar</b>. Si el navegador pregunta si esta página puede acceder a dispositivos de tu red local, elige <b>Permitir</b>.</li>
    </ol>` },
  lmstudio: { nombre: "LM Studio (en esta computadora)", url: "http://localhost:1234/v1", modelo: "", ayuda: () => `
    <ol class="instrucciones">
      <li>En LM Studio descarga un modelo (por ejemplo Qwen3 14B) y cárgalo.</li>
      <li>En <b>Developer</b>, activa <b>Start server</b> y, en la configuración del servidor, <b>Enable CORS</b>.</li>
      <li>Escribe aquí el nombre del modelo tal como aparece en LM Studio y pulsa <b>Probar</b>. Si el navegador pide acceso a tu red local, elige <b>Permitir</b>.</li>
    </ol>` },
  openrouter: { nombre: "OpenRouter (en la nube, hay modelos gratis)", url: "https://openrouter.ai/api/v1", modelo: "meta-llama/llama-3.3-70b-instruct:free", ayuda: () => `
    <p>Crea una cuenta en <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a> y pega la clave. Los modelos que terminan en
      <code>:free</code> son gratis, con límites diarios. Funciona desde cualquier computadora. Los modelos gratis pueden usar lo que envías para entrenar.</p>` },
  groq: { nombre: "Groq (en la nube, muy rápido)", url: "https://api.groq.com/openai/v1", modelo: "llama-3.3-70b-versatile", ayuda: () => `
    <p>Crea una clave en <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a>. Tiene capa gratis con límites por minuto y por día.</p>` },
  otro: { nombre: "Otro compatible con OpenAI", url: "", modelo: "", ayuda: () => `
    <p>Cualquier servicio con el formato de OpenAI (DeepSeek, Mistral, OpenAI…). La dirección debe terminar en <code>/v1</code>.
      Por seguridad, esta página solo se conecta a: esta computadora, OpenRouter, Groq, DeepSeek, Mistral y OpenAI.</p>` },
};

function presetDe(b) {
  const u = b.propioUrl || "";
  return u.includes(":11434") ? "ollama" : u.includes(":1234") ? "lmstudio" : u.includes("openrouter") ? "openrouter" : u.includes("groq") ? "groq" : u ? "otro" : "ollama";
}

function pasoCV(c, b) {
  c.innerHTML = `
    <h2>Tu CV</h2>
    <p>Sube tu CV más completo. Es la <strong>única fuente de verdad</strong>: CV Match nunca agrega experiencia, cifras ni certificaciones que no estén aquí o que no le confirmes.</p>
    <label class="zona-archivo" id="zona">
      <input type="file" id="archivo" accept=".pdf,.docx,.txt,.md" hidden>
      <strong>Elegir archivo</strong> o arrastrarlo aquí <small>PDF, Word (.docx) o texto</small>
      ${b.cvArchivo ? `<span class="nota ok">Cargado: ${esc(b.cvArchivo)}</span>` : ""}
    </label>
    <label class="campo"><span>Texto de tu CV <small>(puedes revisarlo y corregirlo)</small></span>
      <textarea id="cv-texto" rows="14" placeholder="O pega aquí el texto de tu CV">${esc(b.cvTexto)}</textarea></label>
    <p class="nota" id="estado-cv">${b.resumenCV ? "✓ CV leído por la IA." : ""}</p>`;
  const procesar = async archivo => {
    const est = $("#estado-cv");
    try {
      est.textContent = "Leyendo el archivo…";
      b.cvTexto = await leerArchivoCV(archivo);
      b.cvArchivo = archivo.name;
      $("#cv-texto").value = b.cvTexto;
      if (b.cvTexto.trim().length < 200) { est.textContent = "Se extrajo muy poco texto. Si es un PDF escaneado (imagen), pega el texto a mano."; est.className = "nota error"; return; }
      await leerCVconIA(b, est);
    } catch (e) { est.textContent = e.message; est.className = "nota error"; }
  };
  $("#archivo").onchange = e => e.target.files[0] && procesar(e.target.files[0]);
  const zona = $("#zona");
  zona.ondragover = e => { e.preventDefault(); zona.classList.add("encima"); };
  zona.ondragleave = () => zona.classList.remove("encima");
  zona.ondrop = e => { e.preventDefault(); zona.classList.remove("encima"); e.dataTransfer.files[0] && procesar(e.dataTransfer.files[0]); };
  $("#cv-texto").oninput = e => { b.cvTexto = e.target.value; b.resumenCV = ""; };
  $("#cv-texto").onchange = () => { if (b.cvTexto.trim().length >= 200 && (modoServicio() || b.apiKey || b.geminiKey || tieneClave(b, "propio"))) leerCVconIA(b, $("#estado-cv")); };
}

async function leerCVconIA(b, est) {
  est.textContent = "La IA está leyendo tu CV para completar tus datos…";
  est.className = "nota";
  try {
    const campos = Object.entries(CAMPOS).map(([k, v]) => `${k} (${v.nombre})`).join(", ");
    const r = await llamarJSON({
      perfil: b, tarea: "leer_cv", modelo: modeloBarato(b), sistema: P.SISTEMA_LECTOR, maxTokens: 1500,
      mensaje: P.promptLeerCV(b.cvTexto.slice(0, 40000), campos),
      alGastar: c => { b.gasto.usd += c; b.gasto.llamadas++; },
    });
    const d = r.json || {};
    for (const k of ["nombre", "email", "telefono", "linkedin", "ciudad", "pais", "idiomas"]) if (d[k] && !b[k]) b[k] = d[k];
    if (d.seniority && !b.seniority) b.seniority = d.seniority;
    if (d.campo_sugerido && CAMPOS[d.campo_sugerido] && !b.campo) b.campo = d.campo_sugerido;
    b.resumenCV = d.resumen || "";
    est.textContent = "✓ CV leído. Revisa tus datos en el siguiente paso.";
    est.className = "nota ok";
  } catch (e) {
    est.textContent = "No se pudo analizar con IA (" + e.message + "). Puedes seguir y completar los datos a mano.";
    est.className = "nota error";
  }
}

const PAISES = ["Argentina", "Bolivia", "Brasil", "Canadá", "Chile", "Colombia", "Costa Rica", "Ecuador", "El Salvador", "España",
  "Estados Unidos", "Guatemala", "Honduras", "México", "Nicaragua", "Panamá", "Paraguay", "Perú", "Portugal", "Puerto Rico",
  "República Dominicana", "Uruguay", "Venezuela", "Alemania", "Francia", "Italia", "Países Bajos", "Reino Unido"];

function pasoDatos(c, b) {
  c.innerHTML = `
    <h2>Tus datos</h2>
    <p>Se usan en el encabezado de tus CV y para saber a qué ofertas puedes aplicar.</p>
    <div class="rejilla">
      ${b.id === A.ID_NUBE ? "" : campoTexto("d-alias", "Usuario", b.alias, { ph: "Ej. ana.mora", ayuda: "Con este nombre eliges tu perfil al entrar.", auto: "username" })}
      ${campoTexto("d-nombre", "Nombre completo", b.nombre)}
      ${campoTexto("d-email", "Correo", b.email, { tipo: "email" })}
      ${campoTexto("d-telefono", "Teléfono", b.telefono, { tipo: "tel" })}
      ${campoTexto("d-linkedin", "LinkedIn", b.linkedin, { ph: "linkedin.com/in/..." })}
      ${campoTexto("d-ciudad", "Ciudad", b.ciudad)}
      ${campoTexto("d-pais", "País donde vives", b.pais, { lista: "paises" })}
      ${campoTexto("d-idiomas", "Idiomas y nivel", b.idiomas, { ph: "Español nativo, Inglés C1" })}
      <label class="campo"><span>Nivel</span><select id="d-seniority">
        ${["", "junior", "semi-senior", "senior", "lead", "gerencia", "dirección"].map(s => `<option ${b.seniority === s ? "selected" : ""} value="${s}">${s || "—"}</option>`).join("")}
      </select></label>
    </div>
    <datalist id="paises">${PAISES.map(p => `<option value="${p}">`).join("")}</datalist>
    ${perfil || b.id === A.ID_NUBE ? "" : `<h3>Contraseña <small>(recomendada)</small></h3>
    <p class="nota">Con contraseña, tu CV, tus datos y tus claves de IA quedan cifrados en este navegador y nadie más que use esta computadora puede verlos.
      No se puede recuperar si la olvidas: guarda un respaldo desde «Mi perfil».</p>
    <div class="rejilla">
      ${campoTexto("d-pass", "Contraseña", b._contrasena || "", { tipo: "password", auto: "new-password", ayuda: "Mínimo 8 caracteres." })}
      ${campoTexto("d-pass2", "Repite la contraseña", b._contrasena2 || "", { tipo: "password", auto: "new-password" })}
    </div>`}`;
  const mapa = { "d-alias": "alias", "d-nombre": "nombre", "d-email": "email", "d-telefono": "telefono", "d-linkedin": "linkedin", "d-ciudad": "ciudad", "d-pais": "pais", "d-idiomas": "idiomas", "d-seniority": "seniority" };
  for (const [id, k] of Object.entries(mapa)) if ($("#" + id)) $("#" + id).oninput = e => { b[k] = e.target.value.trim(); };
  $("#d-seniority").onchange = e => { b.seniority = e.target.value; };
  if ($("#d-pass")) {
    $("#d-pass").oninput = e => { b._contrasena = e.target.value; };
    $("#d-pass2").oninput = e => { b._contrasena2 = e.target.value; };
  }
}

function pasoAreas(c, b) {
  const campo = CAMPOS[b.campo];
  c.innerHTML = `
    <h2>¿En qué quieres trabajar?</h2>
    <div class="opciones-campo">${Object.entries(CAMPOS).map(([k, v]) => `
      <label class="opcion ${b.campo === k ? "elegida" : ""}"><input type="radio" name="campo" value="${k}" ${b.campo === k ? "checked" : ""}>
        <strong>${v.nombre}</strong><small>${v.descripcion}</small></label>`).join("")}</div>
    ${campo ? `<h3>Áreas de trabajo en ${esc(campo.nombre)}</h3>
      <p class="nota">Cada área se busca por separado. Elige las que te interesen.</p>
      <div class="chips">${campo.areas.map(a => `<label class="chip ${b.areas.includes(a.nombre) ? "elegida" : ""}">
        <input type="checkbox" value="${esc(a.nombre)}" ${b.areas.includes(a.nombre) ? "checked" : ""}>${esc(a.nombre)}${a.remoto ? "" : ' <small title="Suele ser presencial">· presencial</small>'}</label>`).join("")}</div>` : ""}
    <label class="campo"><span>Otras áreas o puestos que quieras buscar <small>(separados por coma, hasta 15; las comas dentro de paréntesis no separan)</small></span>
      <textarea id="propias" rows="3" placeholder="Ej. Capacity Planning Engineer, Cloud migration and modernization (VMware, HCX, hybrid cloud)">${esc((b.areasPropias || []).map(nombreArea).join(", "))}</textarea></label>`;
  $$('input[name="campo"]').forEach(r => r.onchange = () => {
    if (b.campo !== r.value) b.areas = [];
    b.campo = r.value; pasoAreas(c, b);
  });
  $$(".chips input").forEach(ch => ch.onchange = () => {
    b.areas = $$(".chips input:checked").map(x => x.value);
    ch.parentElement.classList.toggle("elegida", ch.checked);
  });
  $("#propias").oninput = e => {
    const previas = new Map((b.areasPropias || []).map(a => [nombreArea(a), a]));
    b.areasPropias = separarAreas(e.target.value).slice(0, 15).map(n => previas.get(n) || n);
  };
}

/** Separa por comas o saltos de línea, sin cortar lo que está entre paréntesis: "Cloud (VMware, HCX), SRE" → 2 áreas. */
function separarAreas(texto) {
  const out = []; let actual = "", nivel = 0;
  for (const ch of texto || "") {
    if (ch === "(" || ch === "[") nivel++;
    if ((ch === ")" || ch === "]") && nivel > 0) nivel--;
    if ((ch === "," || ch === ";" || ch === "\n") && nivel === 0) { out.push(actual); actual = ""; } else actual += ch;
  }
  out.push(actual);
  return out.map(s => s.trim()).filter(Boolean);
}

function pasoDonde(c, b) {
  const m = new Set(b.modalidades);
  c.innerHTML = `
    <h2>¿Dónde quieres trabajar?</h2>
    <div class="opciones-campo">${MODALIDADES.map(x => `
      <label class="opcion ${m.has(x.id) ? "elegida" : ""}"><input type="checkbox" value="${x.id}" ${m.has(x.id) ? "checked" : ""} class="modalidad">
        <strong>${x.nombre}${x.id === "mi_pais" && b.pais ? ` (${esc(b.pais)})` : ""}</strong><small>${x.ayuda}</small></label>`).join("")}</div>
    <div class="rejilla">
      <label class="campo"><span>Tu región para remoto</span><select id="region">
        ${REGIONES.map(r => `<option ${b.region === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      ${campoTexto("destinos", "Países a los que te mudarías", (b.paisesDestino || []).join(", "), { ph: "Ej. España, Canadá", ayuda: "Solo si marcaste «En otros países»." })}
      <label class="campo"><span>Idioma de las ofertas</span><select id="idioma-of">
        ${[["ambos", "Español e inglés"], ["todos", "Español, inglés y portugués"], ["es", "Solo español"], ["en", "Solo inglés"], ["pt", "Solo portugués"]].map(([v, t]) => `<option value="${v}" ${b.idiomaOfertas === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      ${campoTexto("excluir", "Excluir títulos que digan", b.excluir, { ph: "Ej. intern, junior, sales", ayuda: "Palabras separadas por coma." })}
      ${campoTexto("salario", "Salario mínimo deseado (opcional)", b.salarioMinimo, { ph: "Ej. USD 3000 al mes" })}
    </div>
    <h3>Empresas que quieres seguir</h3>
    <p class="nota">Pega el enlace de la página de empleos de cada empresa. CV Match revisa ahí directo, gratis, en cada búsqueda.
      Funciona con portales de ${ATS_SOPORTADOS}. Para encontrarlo, abre "Careers" o "Trabaja con nosotros" en el sitio de la empresa y copia el enlace de la lista de vacantes.</p>
    <ul class="empresas" id="lista-empresas"></ul>
    <div class="en-linea empresa-nueva">
      <input id="emp-nombre" placeholder="Empresa (ej. ServiceNow)">
      <input id="emp-url" placeholder="https://careers.smartrecruiters.com/ServiceNow">
      <button class="secundario" id="emp-agregar">Agregar</button>
    </div>
    <p class="nota" id="emp-estado"></p>
    <details class="avanzado" ${b.apiKey && b.geminiKey ? "open" : ""}><summary>Modelos de IA</summary>
      <p class="nota">Puedes combinar: por ejemplo Gemini para buscar y clasificar ofertas (más barato o gratis) y Claude para analizar y escribir tu CV.</p>
      <div class="rejilla">
        <label class="campo"><span>Para buscar y clasificar ofertas</span><select id="m-busq">${MODELOS.filter(x => tieneClave(b, x.proveedor)).map(x => `<option value="${x.id}" ${b.modeloBusqueda === x.id ? "selected" : ""}>${x.nombre}</option>`).join("")}</select></label>
        <label class="campo"><span>Para analizar y redactar tu CV</span><select id="m-red">${MODELOS.filter(x => tieneClave(b, x.proveedor)).map(x => `<option value="${x.id}" ${b.modeloRedaccion === x.id ? "selected" : ""}>${x.nombre}</option>`).join("")}</select></label>
      </div></details>`;
  $$(".modalidad").forEach(x => x.onchange = () => {
    b.modalidades = $$(".modalidad:checked").map(y => y.value);
    x.closest(".opcion").classList.toggle("elegida", x.checked);
  });
  const pintarEmpresas = () => {
    $("#lista-empresas").innerHTML = (b.empresas || []).map((e, i) => {
      const p = reconocerPortal(e.url);
      return `<li><strong>${esc(e.nombre)}</strong> <small>${p ? esc(p.tipo) : "portal no soportado"}</small> <button class="mini" data-i="${i}" title="Quitar">✕</button></li>`;
    }).join("") || `<li class="nota">Todavía no sigues ninguna empresa.</li>`;
    $$("#lista-empresas .mini").forEach(x => x.onclick = () => { b.empresas.splice(+x.dataset.i, 1); pintarEmpresas(); });
  };
  pintarEmpresas();
  $("#emp-agregar").onclick = () => {
    const nombre = $("#emp-nombre").value.trim(), url = $("#emp-url").value.trim(), est = $("#emp-estado");
    if (!nombre || !url) { est.textContent = "Escribe el nombre de la empresa y el enlace."; est.className = "nota error"; return; }
    if (!reconocerPortal(url)) {
      est.textContent = `Ese enlace no es de un portal compatible (${ATS_SOPORTADOS}). Las vacantes de esa empresa igual pueden aparecer con la búsqueda web con IA.`;
      est.className = "nota error"; return;
    }
    b.empresas = [...(b.empresas || []), { nombre, url }];
    $("#emp-nombre").value = ""; $("#emp-url").value = ""; est.textContent = ""; pintarEmpresas();
  };
  $("#region").onchange = e => { b.region = e.target.value; };
  $("#destinos").oninput = e => { b.paisesDestino = e.target.value.split(",").map(s => s.trim()).filter(Boolean); };
  $("#idioma-of").onchange = e => { b.idiomaOfertas = e.target.value; };
  $("#excluir").oninput = e => { b.excluir = e.target.value; };
  $("#salario").oninput = e => { b.salarioMinimo = e.target.value; };
  $("#m-busq").onchange = e => { b.modeloBusqueda = e.target.value; };
  $("#m-red").onchange = e => { b.modeloRedaccion = e.target.value; };
}

function seccionCuenta() {
  const uso = A.usoAlmacen();
  const kb = Math.round(uso.bytes / 1024);
  return `<section class="tarjeta">
    <h2>Respaldo, gastos y datos</h2>
    <p>Gasto estimado con este perfil: <strong>${dinero(perfil.gasto.usd)}</strong> en ${perfil.gasto.llamadas} llamadas a la IA y ${perfil.gasto.busquedas} búsquedas web de la IA${perfil.gasto.tavily ? `, más ${perfil.gasto.tavily} búsquedas en Tavily (ve tu cupo en app.tavily.com)` : ""}.
      El gasto real lo ves en <a href="https://console.anthropic.com/settings/billing" target="_blank" rel="noopener">console.anthropic.com</a> (Claude) o en <a href="https://aistudio.google.com/usage" target="_blank" rel="noopener">aistudio.google.com</a> (Gemini).</p>
    <p>Respuestas guardadas sobre tu experiencia: <strong>${perfil.hechos.length}</strong>. Espacio usado en este navegador: ${kb} KB (${uso.tipo}).</p>
    <div class="acciones">
      <button class="secundario" id="exportar">Exportar respaldo</button>
      <button class="secundario" id="ver-hechos">Ver mis respuestas guardadas</button>
      <button class="secundario" id="limpiar">Borrar ofertas encontradas</button>
      <button class="peligro" id="borrar">Eliminar este perfil</button>
    </div>
    <div id="hechos-lista"></div>
  </section>
  <section class="tarjeta">
    <h2>Usuario y contraseña</h2>
    ${A.estaProtegido(perfil.id)
      ? `<p>🔒 Tu perfil está protegido: tus datos y claves de IA están cifrados en este navegador. Al salir se pide la contraseña para volver a entrar. Los respaldos que exportes también quedan cifrados con esta contraseña.</p>`
      : `<p>Tu perfil no tiene contraseña: cualquiera que use este navegador puede abrirlo. Ponle una para cifrar tus datos y tus claves de IA.</p>`}
    <div class="rejilla">
      ${campoTexto("s-pass", A.estaProtegido(perfil.id) ? "Nueva contraseña" : "Contraseña", "", { tipo: "password", auto: "new-password", ayuda: "Mínimo 8 caracteres." })}
      ${campoTexto("s-pass2", "Repite la contraseña", "", { tipo: "password", auto: "new-password" })}
    </div>
    <div class="acciones">
      <button class="primario" id="s-poner">${A.estaProtegido(perfil.id) ? "Cambiar contraseña" : "Proteger con contraseña"}</button>
      ${A.estaProtegido(perfil.id) ? `<button class="secundario" id="s-quitar">Quitar la contraseña</button>` : ""}
    </div>
    <p class="nota" id="s-estado"></p>
  </section>`;
}

function conectarCuenta() {
  $("#exportar").onclick = async () => {
    const hayClaves = perfil.apiKey || perfil.geminiKey || perfil.tavilyKey;
    const conClave = hayClaves && confirm(A.estaProtegido(perfil.id)
      ? "¿Incluir tus claves de IA en el respaldo? Quedará cifrado con tu contraseña."
      : "¿Incluir tus claves de IA en el respaldo?\n\nAceptar: las incluye (el archivo NO está cifrado: guárdalo en un lugar seguro).\nCancelar: sin las claves (tendrás que pegarlas al importar).");
    descargar(await A.exportarPerfil(perfil, conClave), `CVMatch_${nombreSeguro(perfil.alias || perfil.nombre)}_${new Date().toISOString().slice(0, 10)}.json`);
  };
  $("#s-poner").onclick = async () => {
    const p1 = $("#s-pass").value, p2 = $("#s-pass2").value, est = $("#s-estado");
    if (p1.length < 8) { est.textContent = "La contraseña debe tener al menos 8 caracteres."; est.className = "nota error"; return; }
    if (p1 !== p2) { est.textContent = "Las contraseñas no coinciden."; est.className = "nota error"; return; }
    est.textContent = "Cifrando…"; est.className = "nota";
    await A.ponerContrasena(perfil, p1);
    aviso("Contraseña guardada. Tu perfil quedó cifrado.");
    enrutar();
  };
  if ($("#s-quitar")) $("#s-quitar").onclick = () => {
    if (!confirm("¿Quitar la contraseña? Tus datos quedarán sin cifrar en este navegador.")) return;
    A.quitarContrasena(perfil); aviso("Contraseña quitada."); enrutar();
  };
  $("#ver-hechos").onclick = () => {
    const l = $("#hechos-lista");
    if (!perfil.hechos.length) { l.innerHTML = `<p class="nota">Aún no hay respuestas. Se guardan cuando respondes las preguntas al adaptar un CV.</p>`; return; }
    l.innerHTML = `<ul class="hechos">${perfil.hechos.map((h, i) => `<li><span class="estado-${esc(h.tiene)}">${esc(h.tiene)}</span>
      <strong>${esc(h.requisito)}</strong> ${esc(h.respuesta)} <button class="mini" data-i="${i}" title="Borrar">✕</button></li>`).join("")}</ul>`;
    $$("#hechos-lista .mini").forEach(x => x.onclick = () => { perfil.hechos.splice(+x.dataset.i, 1); guardar(); $("#ver-hechos").click(); });
  };
  $("#limpiar").onclick = () => {
    if (!confirm("¿Borrar la lista de ofertas encontradas? Tus postulaciones y CVs generados se conservan.")) return;
    perfil.ofertas = []; guardar(); aviso("Ofertas borradas.");
  };
  $("#borrar").onclick = () => {
    if (!confirm(`¿Eliminar el perfil «${perfil.alias}» con su CV, respuestas y postulaciones de este navegador? No se puede deshacer.`)) return;
    A.borrarPerfil(perfil.id); perfil = null; aviso("Perfil eliminado."); ir("inicio");
  };
}

// ---------------------------------------------------------------- buscar
function vistaBuscar() {
  const areas = areasDe(perfil);
  const remoto = (perfil.modalidades || []).some(m => m.startsWith("remoto"));
  app.innerHTML = `
  <section class="tarjeta">
    <h1>Buscar ofertas</h1>
    <details class="opciones-busqueda" ${perfil.ofertas.length ? "" : "open"}><summary>Opciones de búsqueda</summary>
      <h3>Áreas</h3>
      <div class="chips">${areas.map(a => `<label class="chip elegida"><input type="checkbox" class="b-area" value="${esc(a.nombre)}" checked>${esc(a.nombre)}</label>`).join("")}</div>
      <h3>Fuentes</h3>
      <div class="chips">
        <label class="chip elegida"><input type="checkbox" id="b-web" checked>Búsqueda web con IA <small>(LinkedIn, Indeed, portales de empresas…)</small></label>
        ${(perfil.empresas || []).length ? `<label class="chip elegida"><input type="checkbox" id="b-empresas" checked>Empresas que sigues <small>(${perfil.empresas.length})</small></label>` : ""}
        ${BOLSAS.map(x => {
          const marcar = x.id === "arbeitnow" ? remoto && perfil.region === "Europa" : x.id === "getonboard" ? (remoto && perfil.region === "LATAM") || (perfil.modalidades || []).includes("mi_pais") : remoto;
          return `<label class="chip ${marcar ? "elegida" : ""}"><input type="checkbox" class="b-bolsa" value="${x.id}" ${marcar ? "checked" : ""}>${x.nombre} <small>(${x.ayuda})</small></label>`;
        }).join("")}
      </div>
      <label class="check"><input type="checkbox" id="b-forzar"> Buscar en la web también las áreas buscadas hace menos de ${perfil.horasEntreBusquedas || 6} horas <small>(si no, se omiten para no pagar dos veces por lo mismo)</small></label>
      <p class="nota">${modoServicio() ? "La búsqueda web está incluida en tu plan (cada área usa 1 o 2 búsquedas de tu cupo del mes). Las bolsas de empleo no gastan cupo." : `${perfil.tavilyKey ? `Búsqueda web con <strong>Tavily</strong> (gratis hasta 1000 búsquedas al mes; usa 1 o 2 por área) y ${esc(NOMBRE_PROVEEDOR[proveedorDe(perfil.modeloBusqueda)])} solo para leer los resultados, que cuesta centavos. Si Tavily falla, se usa la búsqueda de la IA:` : ""}
        ${!puedeUsarWeb(perfil.modeloBusqueda) ? (perfil.tavilyKey ? "Tu propio modelo lee los resultados gratis." : "<strong>Tu propio modelo no busca en internet:</strong> agrega una clave de Tavily (gratis) en Mi perfil para buscar en la web; mientras tanto se usan las bolsas de empleo y las empresas que sigues.")
        : `Búsqueda web con ${esc(NOMBRE_PROVEEDOR[proveedorDe(perfil.modeloBusqueda)])}. ${proveedorDe(perfil.modeloBusqueda) === "gemini"
        ? "En la capa gratis de Gemini no tiene costo, pero tiene límites diarios."
        : `Costo aproximado: unos ${dinero(areas.length * (perfil.modeloBusqueda === "claude-haiku-5-5" ? 0.04 : 0.25))} por búsqueda completa (${areas.length} áreas).`}`} Las bolsas de empleo son gratis.`}</p>
    </details>
    <div class="acciones">
      <button class="primario" id="buscar">Buscar ahora</button>
      <button class="secundario" id="cancelar" hidden>Detener</button>
      <a class="boton secundario" href="#/adaptar">Ya tengo una oferta: adaptar mi CV</a>
    </div>
    <ol id="progreso" class="progreso" hidden></ol>
  </section>
  <section id="resultados"></section>`;
  $$(".chips input").forEach(x => x.onchange = () => x.parentElement.classList.toggle("elegida", x.checked));
  $("#buscar").onclick = () => buscar();
  $("#cancelar").onclick = () => cancelador && cancelador.abort();
  pintarResultados();
}

async function buscar() {
  const nombres = $$(".b-area:checked").map(x => x.value);
  const areas = areasDe(perfil).filter(a => nombres.includes(a.nombre));
  const usarWeb = $("#b-web").checked;
  const bolsas = $$(".b-bolsa:checked").map(x => x.value);
  const usarEmpresas = !!($("#b-empresas") && $("#b-empresas").checked);
  if (!areas.length) return aviso("Elige al menos un área.", "error");
  if (!usarWeb && !bolsas.length && !usarEmpresas) return aviso("Elige al menos una fuente.", "error");

  // Perfiles importados (por ejemplo de la app de escritorio) pueden no tener el resumen del CV: se genera una vez.
  if (!perfil.resumenCV && perfil.cvTexto) {
    const tmp = document.createElement("p");
    aviso("Preparando un resumen de tu CV para la búsqueda…", "info");
    await leerCVconIA(perfil, tmp);
    guardar();
  }
  ocupado = true; cancelador = new AbortController();
  const senal = cancelador.signal;
  $("#buscar").disabled = true; $("#cancelar").hidden = false;
  const prog = $("#progreso"); prog.hidden = false; prog.innerHTML = "";
  const paso = t => { const li = document.createElement("li"); li.textContent = t; prog.appendChild(li); return li; };

  const forzar = $("#b-forzar").checked;
  let tavilyFallo = false;
  const horas = perfil.horasEntreBusquedas || 6;
  perfil.ultimaBusquedaArea = perfil.ultimaBusquedaArea || {};
  // Duplicados: por enlace y por empresa + puesto (la misma oferta suele estar en LinkedIn, Indeed y el portal de la empresa)
  const conocidas = new Set([...perfil.vistas, ...perfil.ofertas.map(o => o.clave)]);
  for (const o of perfil.ofertas) { const k = claveEmpresaPuesto(o); if (k) conocidas.add(k); }
  const nuevas = [];
  let repetidas = 0, excluidas = 0;
  const agregar = (lista, area) => {
    for (const o of lista) {
      const clave = claveOferta(o), clave2 = claveEmpresaPuesto(o);
      if (!o.titulo) continue;
      if (conocidas.has(clave) || (clave2 && conocidas.has(clave2))) { repetidas++; continue; }
      if (tituloExcluido(o.titulo, perfil)) { excluidas++; continue; }
      conocidas.add(clave); if (clave2) conocidas.add(clave2);
      // En la búsqueda "remoto desde el país" se asigna el área real según el título, si coincide.
      const nombreAreaOferta = area.soloWeb ? (areas.find(a => coincideTitulo(o.titulo, a)) || area).nombre : area.nombre;
      nuevas.push({ ...o, clave, area: nombreAreaOferta, id: A.nuevoId(), encontrada: new Date().toISOString() });
    }
  };
  const modTexto = (perfil.modalidades || []).map(id => (MODALIDADES.find(m => m.id === id) || {}).nombre).join(", ");

  // Búsqueda adicional (una por ronda): trabajos remotos que contratan desde el país del usuario, para todas sus áreas.
  const quiereRemoto = (perfil.modalidades || []).some(m => m.startsWith("remoto"));
  const recorrido = [...areas];
  if (usarWeb && quiereRemoto && perfil.pais) {
    recorrido.push({
      nombre: `Remoto desde ${perfil.pais}`, soloWeb: true, remoto: true,
      consulta: areas.map(a => (a.consulta || a.nombre).split(/\s+OR\s+/i)[0]).slice(0, 4).join(" OR "),
      terminos: [...new Set(areas.flatMap(a => a.terminos || []))],
      extra: `Esta búsqueda es SOLO de puestos 100 % remotos que contraten a personas que viven en ${perfil.pais} (o en toda ${perfil.region || "Latinoamérica"}), de cualquiera de las áreas indicadas. Prioriza empresas extranjeras que contratan en ${perfil.pais} como empleado, contratista o mediante un EOR (Deel, Remote.com, Oyster).`,
    });
  }

  try {
    for (const area of recorrido) {
      if (senal.aborted) break;
      // Áreas casi siempre presenciales: solo bolsas que también publican puestos presenciales.
      const bolsasArea = area.soloWeb ? [] : area.remoto === false ? bolsas.filter(id => (BOLSAS.find(x => x.id === id) || {}).tambienPresencial) : bolsas;
      if (bolsasArea.length) {
        const li = paso(`${area.nombre}: bolsas de empleo…`);
        const { ofertas, errores } = await buscarEnBolsas(bolsasArea, area, perfil);
        const antes = nuevas.length; agregar(ofertas, area);
        li.textContent = `${area.nombre}: ${nuevas.length - antes} ofertas nuevas en bolsas de empleo` + (errores.length ? ` (sin respuesta: ${errores.map(e => e.split(":")[0]).join(", ")})` : "");
      }
      const ultima = perfil.ultimaBusquedaArea[area.nombre];
      const hace = ultima ? (Date.now() - Date.parse(ultima)) / 36e5 : Infinity;
      if (usarWeb && !forzar && hace < horas) {
        paso(`${area.nombre}: búsqueda web omitida (ya se buscó hace ${hace < 1 ? "menos de 1 hora" : Math.floor(hace) + " h"})`);
      } else if (usarWeb) {
        let hecho = false;
        // 1) Tavily (si el usuario tiene clave): busca y la IA solo lee los resultados.
        if ((perfil.tavilyKey || modoServicio()) && !tavilyFallo) {
          const li = paso(`${area.nombre}: buscando en la web con Tavily…`);
          try {
            const resultados = [], urls = new Set();
            for (const q of consultasTavily(perfil, area)) {
              for (const r of await buscarTavily(perfil.tavilyKey, q, { senal })) {
                if (r.url && !urls.has(r.url)) { urls.add(r.url); resultados.push(r); }
              }
              if (!modoServicio()) perfil.gasto.tavily = (perfil.gasto.tavily || 0) + 1;
            }
            let lista = [];
            if (resultados.length) {
              li.textContent = `${area.nombre}: leyendo ${resultados.length} resultados de Tavily con IA…`;
              const r = await llamarJSON({
                perfil, tarea: "leer_resultados", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_LECTOR_RESULTADOS, maxTokens: 4000, senal,
                mensaje: P.promptLeerResultados(perfil, area, resultados), alGastar: gastar,
              });
              // Solo se aceptan ofertas cuyo enlace venga de los resultados: la IA no puede inventar enlaces.
              lista = ((r.json && r.json.ofertas) || []).map(o => ({ ...o, url: (resultados[o.r] || {}).url || "" }))
                .filter(o => urlSegura(o.url));
            }
            const antes = nuevas.length; agregar(lista, area);
            perfil.ultimaBusquedaArea[area.nombre] = new Date().toISOString();
            li.textContent = `${area.nombre}: ${nuevas.length - antes} ofertas nuevas en la web (Tavily)`;
            hecho = true;
          } catch (e) {
            if (e.name === "AbortError") throw e;
            li.className = "error";
            if (String(e.tipo || "").startsWith("tavily")) {
              tavilyFallo = true;   // no se insiste con Tavily en esta búsqueda
              li.textContent = `${area.nombre}: ${e.message} Se usa la búsqueda web de la IA.`;
            } else {
              li.textContent = `${area.nombre}: la búsqueda web falló (${e.message})`;
              if (e.tipo === "clave" || e.tipo === "saldo") throw e;
              hecho = true;
            }
          }
        }
        // 2) Búsqueda web integrada de la IA (sin Tavily o si Tavily falló).
        if (!hecho && !puedeUsarWeb(perfil.modeloBusqueda)) {
          paso(`${area.nombre}: búsqueda web omitida: tu propio modelo no busca en internet. Agrega una clave de Tavily (gratis) en Mi perfil para buscar en la web.`).className = "error";
        } else if (!hecho) {
          const li = paso(`${area.nombre}: buscando en la web con IA (puede tardar 1 minuto)…`);
          try {
            const r = await llamarJSON({
              perfil, tarea: "busqueda_web", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_BUSCADOR, maxTokens: 4000, senal,
              mensaje: P.promptBuscar(perfil, area, modTexto, area.extra), herramientas: ["busqueda"], alGastar: gastar,
            });
            const lista = ((r.json && r.json.ofertas) || []).filter(o => urlSegura(o.url));
            const antes = nuevas.length; agregar(lista, area);
            perfil.ultimaBusquedaArea[area.nombre] = new Date().toISOString();
            li.textContent = `${area.nombre}: ${nuevas.length - antes} ofertas nuevas en la web`;
          } catch (e) {
            if (e.name === "AbortError") throw e;
            li.textContent = `${area.nombre}: la búsqueda web falló (${e.message})`;
            li.className = "error";
            if (e.tipo === "clave" || e.tipo === "saldo" || e.tipo === "busqueda") throw e;
          }
        }
      }
    }

    if (usarEmpresas && !senal.aborted) {
      const li = paso(`Revisando los portales de ${perfil.empresas.length} empresas que sigues…`);
      const { ofertas, errores } = await buscarEnEmpresas(perfil.empresas, areas, perfil);
      const antes = nuevas.length;
      for (const o of ofertas) agregar([o], { nombre: o.area });
      li.textContent = `Empresas que sigues: ${nuevas.length - antes} ofertas nuevas de tus áreas` + (errores.length ? ` (sin respuesta: ${errores.map(e => e.split(":")[0]).join(", ")})` : "");
    }
    if (repetidas || excluidas) paso(`Se omitieron ${repetidas} ofertas repetidas o ya vistas y ${excluidas} con títulos excluidos (sin costo).`);
    if (nuevas.length) {
      const li = paso(`Evaluando ${nuevas.length} ofertas contra tu CV…`);
      for (let i = 0; i < nuevas.length; i += 12) {
        if (senal.aborted) break;
        const lote = nuevas.slice(i, i + 12);
        try {
          const r = await llamarJSON({
            perfil, tarea: "ranking", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_RANKER, maxTokens: 3000, claves: ["ranking"], senal,
            mensaje: P.promptRanking(perfil, lote), alGastar: gastar,
          });
          for (const x of (r.json && r.json.ranking) || []) {
            const o = lote[x.i];
            if (o) Object.assign(o, { puntaje: x.puntaje, elegible: x.elegible, motivo: x.motivo });
          }
        } catch (e) { if (e.name === "AbortError") throw e; console.warn(e); }
        li.textContent = `Evaluando ofertas… ${Math.min(i + 12, nuevas.length)}/${nuevas.length}`;
      }
      li.textContent = `✓ ${nuevas.length} ofertas evaluadas.`;
    } else {
      paso("No aparecieron ofertas nuevas. Prueba con más áreas, otras modalidades o vuelve en unos días.");
    }
  } catch (e) { manejarError(e); }
  finally {
    guardar();
    if (nuevas.length) {
      // Solo se guardan las que pueden ser para su ubicación; las que no, quedan como vistas para no volver a traerlas.
      const descartadas = nuevas.filter(o => !ofertaSirve(o, perfil) && (o.puntaje != null || ubicacionSirve([o.ubicacion, o.restriccion_remoto].filter(Boolean).join(" · "), perfil) === false));
      if (descartadas.length) {
        perfil.vistas.push(...descartadas.map(o => o.clave).filter(Boolean));
        for (const o of descartadas) nuevas.splice(nuevas.indexOf(o), 1);
        paso(`Se dejaron fuera ${descartadas.length} ofertas que no aceptan candidatos desde ${perfil.pais || "tu país"}.`);
      }
      nuevas.sort((a, b) => (b.puntaje ?? -1) - (a.puntaje ?? -1));
      perfil.ofertas = [...nuevas, ...perfil.ofertas];
      guardar();
    }
    ocupado = false; cancelador = null;
    if ($("#buscar")) { $("#buscar").disabled = false; $("#cancelar").hidden = true; pintarResultados(); }
  }
}

let filtro = { min: 0, texto: "" };

function pintarResultados() {
  const cont = $("#resultados");
  if (!cont) return;
  if (!perfil.ofertas.length) { cont.innerHTML = ""; return; }
  const t = filtro.texto.toLowerCase();
  const sirven = perfil.ofertas.filter(o => ofertaSirve(o, perfil));
  const ocultas = perfil.ofertas.length - sirven.length;
  const lista = sirven.filter(o =>
    (o.puntaje ?? 0) >= filtro.min
    && (!t || `${o.titulo} ${o.empresa} ${o.ubicacion}`.toLowerCase().includes(t)))
    .sort((a, b) => (b.encontrada || "").slice(0, 10).localeCompare((a.encontrada || "").slice(0, 10)) || (b.puntaje ?? -1) - (a.puntaje ?? -1));
  cont.innerHTML = `
    <div class="filtros tarjeta">
      <label>Match mínimo <input type="range" id="f-min" min="0" max="90" step="10" value="${filtro.min}"> <strong id="f-min-v">${filtro.min}</strong></label>
      <input type="search" id="f-texto" placeholder="Filtrar por puesto, empresa o lugar" value="${esc(filtro.texto)}">
      <span class="nota">${lista.length} de ${sirven.length}</span>
      ${ocultas ? `<span class="nota">Solo se muestran ofertas abiertas a candidatos desde ${esc(perfil.pais || "tu país")} (${ocultas} ocultas).</span>` : ""}
    </div>
    <ul class="ofertas">${lista.map(tarjetaOferta).join("") || `<li class="nota">Ninguna oferta con estos filtros.</li>`}</ul>`;
  $("#f-min").oninput = e => { filtro.min = +e.target.value; $("#f-min-v").textContent = filtro.min; };
  $("#f-min").onchange = () => pintarResultados();
  $("#f-texto").onchange = e => { filtro.texto = e.target.value; pintarResultados(); };
  $$(".descartar").forEach(b => b.onclick = () => {
    const i = perfil.ofertas.findIndex(o => o.id === b.dataset.id);
    if (i >= 0) { perfil.vistas.push(perfil.ofertas[i].clave); perfil.ofertas.splice(i, 1); guardar(); pintarResultados(); }
  });
}

function insignia(p) {
  if (p == null) return `<span class="insignia gris" title="Sin evaluar">—</span>`;
  const c = p >= 75 ? "alta" : p >= 55 ? "media" : "baja";
  return `<span class="insignia ${c}" title="Match estimado con tu CV">${Math.round(p)}%</span>`;
}

function tarjetaOferta(o) {
  const url = urlSegura(o.url);
  const postulada = perfil.historial.some(h => h.ofertaId === o.id);
  return `<li class="oferta">
    ${insignia(o.puntaje)}
    <div class="oferta-info">
      <h3>${esc(o.titulo)}</h3>
      <p class="oferta-meta"><strong>${esc(o.empresa)}</strong> · ${esc(o.ubicacion || "")} ${o.modalidad ? `· ${esc(o.modalidad)}` : ""}
        ${o.salario ? `· ${esc(o.salario)}` : ""}</p>
      ${o.motivo ? `<p class="oferta-motivo">${o.elegible === false ? "⚠️ " : ""}${esc(o.motivo)}</p>` : ""}
      <p class="oferta-fuente">${esc(o.fuente || "")}${o.fecha ? " · publicada " + esc(o.fecha) : ""} · ${esc(o.area || "")}${postulada ? ' · <span class="ok">CV generado</span>' : ""}</p>
    </div>
    <div class="oferta-acciones">
      ${url ? `<a class="boton secundario" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Ver oferta</a>` : ""}
      <a class="boton primario" href="#/adaptar/${esc(o.id)}">Adaptar CV</a>
      <button class="mini descartar" data-id="${esc(o.id)}" title="No me interesa">Descartar</button>
    </div>
  </li>`;
}

// ---------------------------------------------------------------- adaptar
function vistaAdaptar(id) {
  const oferta = id ? perfil.ofertas.find(o => o.id === id) || perfil.historial.find(h => h.id === id)?.oferta : null;
  const s = { oferta: oferta ? structuredClone(oferta) : { id: A.nuevoId(), titulo: "", empresa: "", url: "", descripcion: "" }, analisis: null, resultado: null };
  if (oferta && !oferta.descripcion && oferta.resumen) s.oferta.descripcion = "";
  app.innerHTML = `
  <section class="tarjeta">
    <h1>Adaptar mi CV</h1>
    <div id="a-oferta"></div>
  </section>
  <section id="a-analisis"></section>
  <section id="a-preguntas"></section>
  <section id="a-resultado"></section>`;
  pintarOfertaAdaptar(s);
}

function textoOferta(o) {
  return [o.titulo && `Puesto: ${o.titulo}`, o.empresa && `Empresa: ${o.empresa}`, o.ubicacion && `Ubicación: ${o.ubicacion}`,
    o.modalidad && `Modalidad: ${o.modalidad}`, o.restriccion_remoto && `Restricción de remoto: ${o.restriccion_remoto}`,
    o.salario && `Salario: ${o.salario}`, "", o.descripcion || o.resumen || ""].filter(x => x !== undefined && x !== null && x !== false).join("\n");
}

function pintarOfertaAdaptar(s) {
  const o = s.oferta;
  const c = $("#a-oferta");
  const corta = (o.descripcion || "").length < 400;
  c.innerHTML = `
    ${o.titulo ? `<p class="oferta-meta"><strong>${esc(o.titulo)}</strong> · ${esc(o.empresa)} · ${esc(o.ubicacion || "")}
       ${urlSegura(o.url) ? ` · <a href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">ver oferta</a>` : ""}</p>` : ""}
    <div class="rejilla">
      <label class="campo ancho"><span>Enlace de la oferta</span>
        <span class="en-linea"><input id="a-url" type="url" value="${esc(o.url)}" placeholder="https://...">
        <button class="secundario" id="a-traer">Traer texto de la oferta</button></span>
        <small>Funciona con la mayoría de portales. Si alguno no deja leerla (LinkedIn a veces), copia y pega el texto abajo.</small></label>
    </div>
    <label class="campo"><span>Texto de la oferta ${corta && o.resumen ? '<small class="error">— solo hay un resumen; trae o pega la oferta completa para un mejor resultado</small>' : ""}</span>
      <textarea id="a-jd" rows="10" placeholder="Pega aquí la descripción completa del puesto">${esc(o.descripcion || o.resumen || "")}</textarea></label>
    <div class="acciones"><button class="primario" id="a-analizar">Analizar mi match</button><span class="nota" id="a-estado"></span></div>`;
  $("#a-url").oninput = e => { o.url = e.target.value.trim(); };
  $("#a-jd").oninput = e => { o.descripcion = e.target.value; };
  $("#a-traer").onclick = () => traerOferta(s);
  $("#a-analizar").onclick = () => analizar(s);
  if (urlSegura(o.url) && corta && !s.intentoTraer) { s.intentoTraer = true; traerOferta(s); }
}

async function traerOferta(s) {
  const o = s.oferta;
  if (!urlSegura(o.url)) return aviso("Escribe un enlace válido (https://...).", "error");
  const est = $("#a-estado");
  est.textContent = "Leyendo la oferta desde el enlace…";
  $("#a-traer").disabled = true;
  try {
    const r = await llamarJSON({
      perfil, tarea: "extraer_oferta", modelo: modeloBarato(perfil, proveedorDe(perfil.modeloBusqueda)), sistema: P.SISTEMA_EXTRACTOR, maxTokens: 6000,
      mensaje: P.promptExtraer(o.url), herramientas: ["fetch"], alGastar: gastar,
    });
    const d = r.json || {};
    if (d.accesible === false || !d.descripcion) throw new Error("La página no se pudo leer. Copia y pega el texto de la oferta.");
    o.descripcion = d.descripcion;
    for (const k of ["titulo", "empresa", "ubicacion", "modalidad"]) if (d[k] && !o[k]) o[k] = d[k];
    est.textContent = "✓ Oferta cargada.";
    pintarOfertaAdaptar(s);
    $("#a-estado").textContent = "✓ Oferta cargada.";
  } catch (e) {
    est.textContent = e instanceof ErrorIA ? e.message : (e.message || "No se pudo leer la página.");
    est.className = "nota error";
  } finally { if ($("#a-traer")) $("#a-traer").disabled = false; }
}

async function analizar(s) {
  const o = s.oferta;
  o.descripcion = $("#a-jd").value.trim();
  if (o.descripcion.length < 150) return aviso("Pega el texto completo de la oferta (es demasiado corto).", "error");
  const btn = $("#a-analizar"); btn.disabled = true;
  const est = $("#a-estado"); est.className = "nota"; est.textContent = "Analizando como lo haría un reclutador (30-60 segundos)…";
  try {
    const r = await llamarJSON({
      perfil, tarea: "analisis", modelo: perfil.modeloRedaccion, sistema: P.SISTEMA_RECLUTADOR, contexto: P.contextoCV(perfil), maxTokens: 9000, claves: ["puntuacion", "requisitos"],
      mensaje: P.promptAnalisis(perfil, textoOferta(o), textoHechos()), alGastar: gastar,
    });
    s.analisis = r.json;
    for (const [k, v] of [["titulo", "puesto"], ["empresa", "empresa"], ["ubicacion", "ubicacion"]]) if (!o[k] && s.analisis[v]) o[k] = s.analisis[v];
    est.textContent = "";
    pintarAnalisis(s);
    pintarPreguntas(s);
    $("#a-analisis").scrollIntoView({ behavior: "smooth" });
  } catch (e) { manejarError(e); est.textContent = ""; }
  finally { btn.disabled = false; }
}

function pintarAnalisis(s) {
  const a = s.analisis, d = a.desglose || {};
  const elig = a.elegible === false ? `<p class="alerta">⚠️ Puede que no seas elegible: ${esc(a.motivo_elegibilidad)}</p>`
    : a.elegible ? `<p class="ok">✓ Elegible desde tu ubicación. ${esc(a.motivo_elegibilidad)}</p>` : "";
  // obligatorios que el candidato confirmó no tener o tiene solo en parte (los «no aparece» todavía se preguntan)
  const faltan = (a.requisitos || []).filter(r => r.tipo === "obligatorio" && ["no_tiene_confirmado", "parcial"].includes(r.estado)).slice(0, 5);
  $("#a-analisis").innerHTML = `<div class="tarjeta">
    <div class="analisis-cab">${insignia(a.puntuacion)}<div><h2>Match de tu CV actual: ${Math.round(a.puntuacion || 0)}/100</h2>
      <p class="nota">Obligatorios ${d.obligatorios ?? "?"}/50 · Deseables ${d.deseables ?? "?"}/20 · Nivel ${d.seniority ?? "?"}/15 · Industria ${d.industria ?? "?"}/15</p></div></div>
    <p>${esc(a.justificacion)}</p>
    ${elig}
    ${(a.eliminatorios || []).some(x => x.cumple !== "si") ? `<h3>Requisitos eliminatorios a revisar</h3><ul>${a.eliminatorios.filter(x => x.cumple !== "si").map(x => `<li><span class="estado-${x.cumple === "no" ? "no" : "parcial"}">${esc(x.cumple)}</span> ${esc(x.requisito)} <small>${esc(x.detalle)}</small></li>`).join("")}</ul>` : ""}
    <div class="dos-col">
      <div><h3>Palabras clave que faltan</h3><p class="cv-chips">${(a.palabras_clave_faltantes || []).map(esc).join(" · ")}</p></div>
      <div><h3>Lo que un reclutador vería primero</h3><ul>${(a.red_flags || []).map(r => `<li><strong>${esc(r.flag)}</strong> — ${esc(r.como_corregir)}</li>`).join("")}</ul></div>
    </div>
    <details><summary>Requisitos de la oferta (${(a.requisitos || []).length})</summary>
      <ul class="requisitos">${(a.requisitos || []).map(r => `<li><span class="estado-${estadoClase(r.estado)}">${esc(r.estado.replace(/_/g, " "))}</span>
        ${esc(r.requisito)} <small>${esc(r.evidencia)}</small>
        ${estadoClase(r.estado) !== "si" ? `<a class="ver-cursos" href="#/capacitacion/${encodeURIComponent(r.requisito)}">ver cursos</a>` : ""}</li>`).join("")}</ul></details>
    ${faltan.length ? `<p class="te-falta"><strong>Te falta:</strong> ${faltan.map(r => `<a href="#/capacitacion/${encodeURIComponent(r.requisito)}">${esc(r.requisito)}</a>`).join(" · ")}
      <small>Cada enlace la agrega a «Mi capacitación» con cursos para cerrarla.</small></p>` : ""}
    ${(a.sugerencias || []).length ? `<details><summary>Sugerencias para subir el match</summary><ul>${a.sugerencias.map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}
  </div>`;
}

function estadoClase(e) {
  return /^cumple/.test(e) ? "si" : e === "parcial" ? "parcial" : e === "no_aparece" ? "pregunta" : "no";
}

function pintarPreguntas(s) {
  const reqs = (s.analisis.requisitos || []).filter(r => (r.estado === "no_aparece" || r.estado === "parcial") && r.pregunta);
  s.respuestas = reqs.map(r => {
    const previo = perfil.hechos.find(h => h.requisito.toLowerCase() === r.requisito.toLowerCase());
    return { requisito: r.requisito, pregunta: r.pregunta, tiene: previo ? previo.tiene : "", respuesta: previo ? previo.respuesta : "" };
  });
  const c = $("#a-preguntas");
  c.innerHTML = `<div class="tarjeta">
    <h2>${reqs.length ? "Antes de escribir tu CV: lo que tu CV no dice" : "Tu CV adaptado"}</h2>
    ${reqs.length ? `<p>Responde solo lo que sea cierto. Lo que confirmes se usa en este CV y queda guardado para próximas ofertas. Puedes dejar en blanco lo que no aplique.</p>
    <ol class="preguntas">${s.respuestas.map((r, i) => `<li>
      <p><strong>${esc(r.pregunta)}</strong><br><small>${esc(r.requisito)}</small></p>
      <div class="segmentado">${[["si", "Sí"], ["parcial", "En parte / solo formación"], ["no", "No"]].map(([v, t]) =>
        `<label><input type="radio" name="p${i}" value="${v}" ${r.tiene === v ? "checked" : ""}>${t}</label>`).join("")}</div>
      <input class="detalle" data-i="${i}" placeholder="Detalle (dónde, cuánto tiempo, con qué resultado)" value="${esc(r.respuesta)}">
    </li>`).join("")}</ol>` : `<p>Tu CV ya cubre los requisitos principales.</p>`}
    <div class="rejilla">
      <label class="campo"><span>Idioma del CV</span><select id="g-idioma">
        ${[["es", "Español"], ["en", "Inglés"], ["pt", "Portugués"]].map(([v, n]) => `<option value="${v}" ${(["en", "pt"].includes(s.analisis.idioma_oferta) ? s.analisis.idioma_oferta : "es") === v ? "selected" : ""}>${n}</option>`).join("")}</select>
        <small>Por defecto, el idioma de la oferta.</small></label>
      <label class="campo"><span>Largo máximo</span><select id="g-paginas"><option value="1">1 página</option><option value="2" selected>2 páginas</option><option value="3">3 páginas</option></select></label>
      <label class="check"><input type="checkbox" id="g-carta"> Generar también carta de presentación</label>
    </div>
    <div class="acciones"><button class="primario" id="generar">Generar mi CV adaptado</button><span class="nota" id="g-estado"></span></div>
  </div>`;
  $$(".preguntas input[type=radio]").forEach(x => x.onchange = () => { s.respuestas[+x.name.slice(1)].tiene = x.value; });
  $$(".preguntas .detalle").forEach(x => x.oninput = () => { s.respuestas[+x.dataset.i].respuesta = x.value.trim(); });
  $("#generar").onclick = () => generar(s);
}

function guardarRespuestas(s) {
  for (const r of s.respuestas || []) {
    if (!r.tiene) continue;
    const i = perfil.hechos.findIndex(h => h.requisito.toLowerCase() === r.requisito.toLowerCase());
    const h = { requisito: r.requisito, respuesta: r.respuesta, tiene: r.tiene, fecha: new Date().toISOString() };
    if (i >= 0) perfil.hechos[i] = h; else perfil.hechos.push(h);
  }
  guardar();
}

async function generar(s) {
  guardarRespuestas(s);
  const idioma = $("#g-idioma").value, paginas = $("#g-paginas").value, carta = $("#g-carta").checked;
  const btn = $("#generar"); btn.disabled = true;
  const est = $("#g-estado"); est.textContent = "Escribiendo tu CV (1-2 minutos)…";
  try {
    const jd = textoOferta(s.oferta);
    const r = await llamarJSON({
      perfil, tarea: "cv", modelo: perfil.modeloRedaccion, sistema: P.SISTEMA_REDACTOR, contexto: P.contextoCV(perfil), maxTokens: 12000, claves: ["cv"],
      mensaje: P.promptReescritura(perfil, jd, s.analisis, textoHechos(), idioma, paginas), alGastar: gastar,
    });
    const res = r.json;
    if (!res || !res.cv) throw new ErrorIA("La IA no devolvió el CV. Intenta de nuevo.", "formato");
    let textoCarta = "";
    if (carta) {
      est.textContent = "Escribiendo la carta…";
      const rc = await llamar({ perfil, tarea: "carta", modelo: perfil.modeloRedaccion, sistema: P.SISTEMA_CARTA, maxTokens: 2000, mensaje: P.promptCarta(perfil, jd, res.cv, idioma), alGastar: gastar });
      textoCarta = rc.texto.trim();
    }
    const entrada = {
      id: A.nuevoId(), ofertaId: s.oferta.id, fecha: new Date().toISOString(), estado: "por aplicar",
      titulo: s.oferta.titulo || s.analisis.puesto, empresa: s.oferta.empresa || s.analisis.empresa, url: s.oferta.url,
      puntaje: s.analisis.puntuacion, idioma, cv: res.cv, carta: textoCarta,
      incluidas: res.palabras_clave_incluidas || [], noIncluidas: res.palabras_clave_no_incluidas || [],
      // brechas de esta oferta para «Mejorar mi perfil»
      brechas: (s.analisis.requisitos || []).map(r => ({
        habilidad: r.requisito, tipo: r.tipo === "obligatorio" ? "obligatorio" : "deseable",
        estado: /^cumple/.test(r.estado || "") ? "cumple" : r.estado === "parcial" ? "parcial" : "falta",
      })),
      oferta: { ...s.oferta, descripcion: (s.oferta.descripcion || "").slice(0, 6000) },
    };
    perfil.historial.unshift(entrada);
    guardar();
    est.textContent = "";
    pintarResultado(entrada);
    $("#a-resultado").scrollIntoView({ behavior: "smooth" });
  } catch (e) { manejarError(e); est.textContent = ""; }
  finally { btn.disabled = false; }
}

function pintarResultado(h) {
  const c = $("#a-resultado");
  if (!h.cv) {
    // Postulación importada de la app de escritorio: el CV quedó como archivo en esa computadora.
    c.innerHTML = `<div class="tarjeta"><h2>${esc(h.titulo)} · ${esc(h.empresa)}</h2>
      <p>${esc(h.ubicacion || "")}${h.puntaje != null ? ` · match ${Math.round(h.puntaje)}%` : ""} · estado: ${esc(h.estado)}</p>
      <p class="nota">Esta postulación viene de la app de escritorio. Su CV está guardado como archivo en tu computadora${h.archivo ? `: <code>${esc(h.archivo)}</code>` : "."}</p>
      ${urlSegura(h.url) ? `<a class="boton secundario" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">Ir a la oferta</a>` : ""}</div>`;
    return;
  }
  c.innerHTML = `<div class="tarjeta">
    <h2>Tu CV para ${esc(h.titulo)} · ${esc(h.empresa)}</h2>
    <div class="acciones">
      <button class="primario" id="r-word">Descargar Word</button>
      <button class="secundario" id="r-pdf">Imprimir / guardar PDF</button>
      ${h.carta ? `<button class="secundario" id="r-carta">Descargar carta (Word)</button><button class="secundario" id="r-copiar">Copiar carta</button>` : ""}
      ${urlSegura(h.url) ? `<a class="boton secundario" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">Ir a la oferta</a>` : ""}
    </div>
    ${(h.noIncluidas || []).length ? `<p class="nota">No se incluyeron porque tu CV y tus respuestas no las respaldan: ${h.noIncluidas.map(x => esc(x.palabra)).join(", ")}.</p>` : ""}
    <p class="nota">Revisa el CV antes de enviarlo. Queda guardado en «Mis postulaciones».</p>
    <div class="vista-cv">${cvHTML(h.cv, h.idioma)}</div>
    ${h.carta ? `<h3>Carta de presentación</h3><div class="carta">${esc(h.carta).replace(/\n/g, "<br>")}</div>` : ""}
  </div>`;
  conectarDescargas(h);
}

function conectarDescargas(h, raiz = document) {
  const base = `CV_${nombreSeguro(perfil.nombre)}_${nombreSeguro(h.empresa)}`;
  const w = $("#r-word", raiz); if (w) w.onclick = async () => descargar(await cvDocx(h.cv, h.idioma), base + ".docx");
  const p = $("#r-pdf", raiz); if (p) p.onclick = () => imprimirCV(h.cv, h.idioma);
  const c = $("#r-carta", raiz); if (c) c.onclick = async () => descargar(await cartaDocx(h.carta, perfil.nombre), `Carta_${nombreSeguro(perfil.nombre)}_${nombreSeguro(h.empresa)}.docx`);
  const cp = $("#r-copiar", raiz); if (cp) cp.onclick = async () => { await navigator.clipboard.writeText(h.carta); aviso("Carta copiada."); };
}

// ---------------------------------------------------------------- historial
const ESTADOS = ["por aplicar", "aplicado", "entrevista", "oferta", "rechazado", "descartado"];

function vistaHistorial(id) {
  if (id) {
    const h = perfil.historial.find(x => x.id === id);
    if (h) {
      app.innerHTML = `<section class="tarjeta"><a href="#/historial">← Mis postulaciones</a></section><section id="a-resultado"></section>`;
      pintarResultado(h);
      return;
    }
  }
  const hs = perfil.historial;
  const cuenta = ESTADOS.map(e => [e, hs.filter(h => h.estado === e).length]).filter(([, n]) => n);
  app.innerHTML = `<section class="tarjeta">
    <h1>Mis postulaciones</h1>
    ${hs.length ? `<p class="nota">${cuenta.map(([e, n]) => `${n} ${e}`).join(" · ")}</p>
    <div class="tabla-envoltura"><table class="tabla">
      <thead><tr><th>Puesto</th><th>Empresa</th><th>Match</th><th>CV creado</th><th>Estado</th><th></th></tr></thead>
      <tbody>${hs.map(h => `<tr>
        <td><a href="#/historial/${esc(h.id)}">${esc(h.titulo)}</a></td><td>${esc(h.empresa)}</td><td>${insignia(h.puntaje)}</td>
        <td>${fecha(h.fecha)}</td>
        <td><select class="h-estado" data-id="${esc(h.id)}">${ESTADOS.map(e => `<option ${h.estado === e ? "selected" : ""}>${e}</option>`).join("")}</select></td>
        <td class="acciones-fila">${urlSegura(h.url) ? `<a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer" title="Abrir la oferta">↗</a>` : ""}
          <button class="mini h-borrar" data-id="${esc(h.id)}" title="Borrar">✕</button></td></tr>`).join("")}</tbody>
    </table></div>` : `<p>Aún no has generado CVs. Busca ofertas o pega una oferta en <a href="#/adaptar">Adaptar CV</a>.</p>`}
  </section>`;
  $$(".h-estado").forEach(s => s.onchange = () => { perfil.historial.find(h => h.id === s.dataset.id).estado = s.value; guardar(); vistaHistorial(); });
  $$(".h-borrar").forEach(b => b.onclick = () => {
    if (!confirm("¿Borrar esta postulación y su CV generado?")) return;
    perfil.historial = perfil.historial.filter(h => h.id !== b.dataset.id); guardar(); vistaHistorial();
  });
}

// ---------------------------------------------------------------- mejorar mi perfil
const ESTADOS_PLAN = ["pendiente", "en curso", "terminado"];

function vistaMejorar() {
  const d = perfil.diagnostico;
  const t = perfil.top5;
  const { cnt, det, usadas } = calcularBrechas();
  const candidatas = ofertasParaBrechas();
  const pendientes = candidatas.filter(o => !perfil.brechasCache[o.clave]).length;
  app.innerHTML = `
  <section class="tarjeta">
    <h1>Mejorar mi perfil</h1>
    <p class="nota">Dos miradas: cómo ve un reclutador tu CV hoy (puntos fuertes, puntos negativos y cómo corregirlos), y qué te piden las
      ofertas que encontraste y todavía no tienes. Nada de esto cambia tu CV solo: tú decides qué corregir y qué aprender.</p>
  </section>

  <section class="tarjeta">
    <div class="titulo-accion"><h2>Diagnóstico de tu CV</h2>
      <button class="${d ? "secundario" : "primario"}" id="m-diag">${d ? "Volver a revisar" : "Revisar mi CV"}</button></div>
    <p class="nota" id="m-diag-estado">${d ? `Revisado el ${fecha(d.fecha)}.` : "Una revisión cuesta unos centavos con Claude Sonnet o es gratis con la capa gratis de Gemini."}</p>
    <div id="m-diag-res">${d ? htmlDiagnostico(d.json) : ""}</div>
  </section>

  <section class="tarjeta">
    <div class="titulo-accion"><h2>Lo que te piden las ofertas y no tienes</h2>
      <button class="primario" id="m-brechas">${t ? "Actualizar" : "Calcular"} brechas y Top 5</button></div>
    <p class="nota">Compara cada oferta relevante (match de 40 o más, para tu ubicación) contra tu CV y tus respuestas confirmadas.
      Pesan más los requisitos obligatorios, las ofertas donde casi encajas (match 60-85) y las ofertas a las que generaste CV.
      Lo que ya confirmaste que dominas no cuenta. ${candidatas.length ? `${candidatas.length} ofertas relevantes, ${pendientes} sin comparar todavía.` : "Primero haz una búsqueda o genera un CV."}</p>
    <ol id="m-progreso" class="progreso" hidden></ol>
    <div id="m-top5">${t ? htmlTop5(t, usadas) : ""}</div>
    ${cnt.size ? `<details><summary>Todas las brechas (${usadas} ofertas comparadas)</summary>
      <div class="tabla-envoltura"><table class="tabla">
        <thead><tr><th>Habilidad</th><th>Peso</th><th>Ofertas</th><th>Obligatoria en</th><th title="Obligatoria en ofertas donde tu match es 60-85: cerrarla te vuelve candidato fuerte">Decisiva en</th></tr></thead>
        <tbody>${[...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([h, w]) => `<tr><td>${esc(h)}</td><td>${w.toFixed(1)}</td>
          <td>${det[h].ofertas.size}</td><td>${det[h].obligatorio}</td><td>${det[h].decisivas}</td></tr>`).join("")}</tbody>
      </table></div></details>` : ""}
  </section>

  ${t || (d && habilidadesDiagnostico(d.json).length) ? `<section class="tarjeta">
    <div class="titulo-accion"><h2>Mi plan de estudio</h2><a class="boton primario" href="#/capacitacion">Ir a Mi capacitación</a></div>
    <p class="nota">Tus cursos, certificaciones sugeridas y avance quedan juntos en «Mi capacitación».</p>
  </section>` : ""}`;

  $("#m-diag").onclick = () => diagnosticar();
  conectarDiagnostico();
  $("#m-brechas").onclick = () => actualizarBrechas();
  if ($("#m-plan")) $("#m-plan").onclick = () => guardarPlan(t.lista);
  if ($("#m-recalc")) $("#m-recalc").onclick = () => recalcularMatch();
}

function htmlDiagnostico(j) {
  if (!j) return "";
  const cursosDiag = (perfil.diagnostico && perfil.diagnostico.cursos) || {};
  const porAprender = habilidadesDiagnostico(j);
  const grav = g => g === "alta" ? "no" : g === "media" ? "parcial" : "pregunta";
  return `<div class="analisis-cab">${insignia(j.calificacion)}<div><h3>Competitividad de tu CV: ${Math.round(j.calificacion || 0)}/100</h3>
      <p>${esc(j.resumen)}</p></div></div>
    <div class="dos-col">
      <div><h3>Puntos fuertes</h3><ul>${(j.fuertes || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>
      <div><h3>Mejoras rápidas</h3><ul>${(j.mejoras_rapidas || []).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>
    </div>
    <h3>Puntos negativos y cómo corregirlos</h3>
    <ul class="negativos">${(j.negativos || []).map(n => {
      const ap = (n.aprender || "").trim();
      const c = ap && cursosDiag[ap.toLowerCase()];
      return `<li><span class="estado-${grav(n.gravedad)}">${esc(n.gravedad || "")}</span>
      <strong>${esc(n.punto)}</strong><br><small>${esc(n.por_que)}</small><br>→ ${esc(n.como_corregir)}
      ${ap ? `<div class="aprender"><strong>Para cerrarlo, aprende: ${esc(ap)}</strong>${c && c.certificacion_sugerida ? ` · certificación sugerida: ${esc(c.certificacion_sugerida)}` : ""}
        <ul class="cursos">${ordenarCursos(c && c.cursos).map(x => `<li><span class="etiqueta-curso">${esc(NOMBRE_TIPO_CURSO[tipoCurso(x)])}</span>
          <a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.nombre)}</a> · ${esc(x.plataforma || "")} · ${x.gratis ? "gratis" : "de pago o suscripción"}</li>`).join("")}
          ${enlacesBusquedaCursos(ap, c && c.cursos)}</ul></div>` : ""}</li>`;
    }).join("")}</ul>
    ${porAprender.length ? `<div class="acciones"><button class="secundario" id="m-cursos-diag">${Object.keys(cursosDiag).length ? "Volver a buscar" : "Buscar"} cursos del fabricante, Udemy y Coursera para tus puntos débiles</button>
      <span class="nota" id="m-cursos-estado"></span></div>` : ""}
    ${(j.palabras_clave_faltantes || []).length ? `<h3>Palabras clave del mercado que no aparecen en tu CV</h3>
      <p class="nota">Agrégalas solo si de verdad las tienes. Si las tienes, confírmalas al adaptar un CV y quedarán guardadas.</p>
      <p class="cv-chips">${j.palabras_clave_faltantes.map(esc).join(" · ")}</p>` : ""}`;
}

function habilidadesDiagnostico(j) {
  const vistos = new Set(), lista = [];
  for (const n of (j && j.negativos) || []) {
    const h = (n.aprender || "").trim();
    if (h && !vistos.has(h.toLowerCase())) { vistos.add(h.toLowerCase()); lista.push(h); }
  }
  return lista.slice(0, 6);
}

async function buscarCursosDiagnostico() {
  const btn = $("#m-cursos-diag"), est = $("#m-cursos-estado");
  const habilidades = habilidadesDiagnostico(perfil.diagnostico.json);
  btn.disabled = true; est.textContent = `Buscando cursos para ${habilidades.length} habilidades (1-2 minutos)…`;
  try {
    const r = await llamarJSON({
      perfil, tarea: "cursos", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_TOP, maxTokens: 5000, herramientas: ["busqueda"],
      mensaje: P.promptCursos(habilidades), alGastar: gastar,
    });
    const cursos = {};
    for (const x of (r.json && r.json.habilidades) || []) if (x.habilidad) cursos[x.habilidad.trim().toLowerCase()] = x;
    // por si la IA cambió levemente el nombre: se asocia por orden
    habilidades.forEach((h, i) => { if (!cursos[h.toLowerCase()] && (r.json.habilidades || [])[i]) cursos[h.toLowerCase()] = r.json.habilidades[i]; });
    perfil.diagnostico.cursos = cursos;
    guardar();
    $("#m-diag-res").innerHTML = htmlDiagnostico(perfil.diagnostico.json);
    conectarDiagnostico();
  } catch (e) {
    manejarError(e);
    est.textContent = "No se pudo buscar con IA. Usa los enlaces «Buscar más en» de cada punto.";
  } finally { if ($("#m-cursos-diag")) $("#m-cursos-diag").disabled = false; }
}

function conectarDiagnostico() {
  if ($("#m-cursos-diag")) $("#m-cursos-diag").onclick = () => buscarCursosDiagnostico();
}

function htmlTop5(t, usadas) {
  return `<h3>Top 5 habilidades que te conviene aprender <small>(actualizado el ${fecha(t.fecha)}, ${usadas} ofertas)</small></h3>
    <ol class="top5">${t.lista.map(s => `<li>
      <strong>${esc(s.habilidad)}</strong> <small>· aparece en ${esc(s.aparece_en_ofertas ?? "?")} ofertas</small>
      <p>${esc(s.por_que)}</p>
      ${s.certificacion_sugerida ? `<p><strong>Certificación sugerida:</strong> ${esc(s.certificacion_sugerida)}</p>` : ""}
      <ul class="cursos">${ordenarCursos(s.cursos).map(c => `<li><span class="etiqueta-curso">${esc(NOMBRE_TIPO_CURSO[tipoCurso(c)])}</span>
        <a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.nombre)}</a>
        · ${esc(c.plataforma || "")} · ${c.gratis ? "gratis" : "de pago o suscripción"}</li>`).join("")}
        ${enlacesBusquedaCursos(s.habilidad, s.cursos)}</ul>
    </li>`).join("")}</ol>`;
}

const NOMBRE_TIPO_CURSO = { fabricante: "Oficial del fabricante", udemy: "Udemy", coursera: "Coursera", otro: "Otro" };
const ORDEN_TIPO_CURSO = ["fabricante", "udemy", "coursera", "otro"];

function tipoCurso(c) {
  const u = (c.url || "").toLowerCase();
  if (u.includes("udemy.com")) return "udemy";
  if (u.includes("coursera.org")) return "coursera";
  return ORDEN_TIPO_CURSO.includes(c.tipo) ? c.tipo : "otro";
}

function ordenarCursos(cursos) {
  return (cursos || []).filter(c => urlSegura(c.url))
    .sort((a, b) => ORDEN_TIPO_CURSO.indexOf(tipoCurso(a)) - ORDEN_TIPO_CURSO.indexOf(tipoCurso(b)));
}

/** Enlaces de búsqueda para los tipos de curso que la IA no encontró (siempre funcionan). */
function enlacesBusquedaCursos(h, cursos) {
  const q = encodeURIComponent(h);
  const hay = new Set(ordenarCursos(cursos).map(tipoCurso));
  const enlaces = [];
  if (!hay.has("fabricante")) enlaces.push(`<a href="https://www.google.com/search?q=${encodeURIComponent(h + " official training free")}" target="_blank" rel="noopener noreferrer">formación oficial del fabricante</a>`);
  enlaces.push(`<a href="https://www.udemy.com/courses/search/?q=${q}" target="_blank" rel="noopener noreferrer">Udemy</a>`);
  enlaces.push(`<a href="https://www.coursera.org/search?query=${q}" target="_blank" rel="noopener noreferrer">Coursera</a>`);
  enlaces.push(`<a href="https://www.linkedin.com/learning/search?keywords=${q}" target="_blank" rel="noopener noreferrer">LinkedIn Learning</a>`);
  return `<li class="nota">Buscar más en: ${enlaces.join(" · ")}</li>`;
}

async function diagnosticar() {
  const btn = $("#m-diag"), est = $("#m-diag-estado");
  btn.disabled = true; est.className = "nota"; est.textContent = "Revisando tu CV como lo haría un reclutador (30-60 segundos)…";
  try {
    const r = await llamarJSON({
      perfil, tarea: "diagnostico", modelo: perfil.modeloRedaccion, sistema: P.SISTEMA_DIAGNOSTICO, contexto: P.contextoCV(perfil), maxTokens: 5000,
      mensaje: P.promptDiagnostico(perfil, textoHechos()), alGastar: gastar,
    });
    perfil.diagnostico = { fecha: new Date().toISOString(), json: r.json };
    guardar();
    est.textContent = `Revisado el ${fecha(perfil.diagnostico.fecha)}.`;
    $("#m-diag-res").innerHTML = htmlDiagnostico(r.json);
    conectarDiagnostico();
    btn.textContent = "Volver a revisar";
  } catch (e) { manejarError(e); est.textContent = ""; }
  finally { btn.disabled = false; }
}

function ofertasParaBrechas() {
  const enHistorial = new Set(perfil.historial.map(h => h.ofertaId));
  return perfil.ofertas.filter(o => (o.puntaje ?? 0) >= 40 && ofertaSirve(o, perfil) && !enHistorial.has(o.id)
    && (o.descripcion || o.resumen || "").length >= 150);
}

/** Suma las brechas de las ofertas comparadas y de las postulaciones (pesos como en la app de escritorio). */
function calcularBrechas() {
  const cnt = new Map(), det = {};
  const confirmadas = new Set(perfil.hechos.filter(h => h.tiene === "si").map(h => h.requisito.toLowerCase()));
  const terminadas = new Set(Object.entries(perfil.planEstudio).filter(([, v]) => v.estado === "terminado").map(([k]) => k.toLowerCase()));
  const sumar = (h, tipo, estado, peso, match, oferta) => {
    h = (h || "").trim();
    if (!h || estado === "cumple" || confirmadas.has(h.toLowerCase()) || terminadas.has(h.toLowerCase())) return;
    const w = (tipo === "obligatorio" ? 2 : 1) * (estado === "parcial" ? 0.5 : 1) * peso;
    cnt.set(h, (cnt.get(h) || 0) + w);
    const d = det[h] = det[h] || { ofertas: new Set(), obligatorio: 0, decisivas: 0 };
    d.ofertas.add(oferta);
    d.obligatorio += tipo === "obligatorio";
    d.decisivas += tipo === "obligatorio" && match >= 60 && match <= 85 ? 1 : 0;
  };
  let usadas = 0;
  for (const o of ofertasParaBrechas()) {
    const c = perfil.brechasCache[o.clave];
    if (!c) continue;
    usadas++;
    const m = o.puntaje || 0, peso = m >= 60 && m <= 85 ? 1.5 : m > 85 ? 1.2 : 0.6;
    for (const r of c.requisitos || []) sumar(r.habilidad, r.tipo, r.estado, peso, m, o.clave);
  }
  // Postulaciones con CV generado: pesan el doble
  for (const h of perfil.historial) {
    if (!(h.brechas || []).length) continue;
    usadas++;
    for (const r of h.brechas) sumar(r.habilidad, r.tipo, r.estado, 2, h.puntaje || 0, h.id);
  }
  return { cnt, det, usadas };
}

async function actualizarBrechas() {
  const btn = $("#m-brechas"); btn.disabled = true;
  const prog = $("#m-progreso"); prog.hidden = false; prog.innerHTML = "";
  const paso = t => { const li = document.createElement("li"); li.textContent = t; prog.appendChild(li); return li; };
  try {
    const pend = ofertasParaBrechas().filter(o => !perfil.brechasCache[o.clave])
      .sort((a, b) => (b.puntaje || 0) - (a.puntaje || 0)).slice(0, 40);
    if (pend.length) {
      const li = paso(`Comparando ${pend.length} ofertas contra tu CV…`);
      for (let i = 0; i < pend.length; i += 5) {
        const lote = pend.slice(i, i + 5);
        try {
          const r = await llamarJSON({
            perfil, tarea: "brechas", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_BRECHAS, contexto: P.contextoCV(perfil), maxTokens: 5000,
            mensaje: P.promptBrechasLote(lote, textoHechos()), alGastar: gastar,
          });
          for (const x of (r.json && r.json.ofertas) || []) {
            const o = lote[x.i];
            if (o) perfil.brechasCache[o.clave] = { fecha: new Date().toISOString(), requisitos: (x.requisitos || []).slice(0, 12) };
          }
          guardar();
        } catch (e) {
          if (e.tipo === "clave" || e.tipo === "saldo") throw e;
          paso(`No se pudo comparar un grupo de ofertas: ${e.message}`).className = "error";
        }
        li.textContent = `Comparando ofertas contra tu CV… ${Math.min(i + 5, pend.length)}/${pend.length}`;
      }
      li.textContent = `✓ ${pend.length} ofertas comparadas.`;
    }
    const { cnt, det, usadas } = calcularBrechas();
    if (!cnt.size) {
      paso(usadas ? "No hay brechas: cumples o confirmaste todo lo que piden tus ofertas." : "No hay ofertas para comparar. Haz una búsqueda o genera un CV.");
      return;
    }
    const texto = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)
      .map(([h, w]) => `- ${h}: peso ${w.toFixed(1)}, en ${det[h].ofertas.size} ofertas, obligatoria en ${det[h].obligatorio}, decisiva en ${det[h].decisivas}`).join("\n");
    const li = paso("Eligiendo tu Top 5 y buscando cursos…");
    let r;
    try {
      r = await llamarJSON({
        perfil, tarea: "top5", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_TOP, maxTokens: 5000, herramientas: ["busqueda"],
        mensaje: P.promptTop5(texto, textoHechos(), true), alGastar: gastar,
      });
    } catch (e) {
      if (e.tipo === "clave" || e.tipo === "saldo") throw e;
      li.textContent = "La búsqueda de cursos no estuvo disponible: armo el Top 5 sin ella (con enlaces para buscar cursos).";
      r = await llamarJSON({
        perfil, tarea: "top5", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_TOP, maxTokens: 4000,
        mensaje: P.promptTop5(texto, textoHechos(), false), alGastar: gastar,
      });
    }
    const lista = ((r.json && r.json.top5) || []).slice(0, 5);
    perfil.top5 = { fecha: new Date().toISOString(), lista };
    guardar();
    vistaMejorar();
  } catch (e) { manejarError(e); }
  finally { if ($("#m-brechas")) $("#m-brechas").disabled = false; }
}

function guardarPlan(lista, volver = vistaMejorar) {
  let terminados = 0, avisos = [];
  lista.forEach((s, i) => {
    let estado = $(`.plan-estado[data-i="${i}"]`).value;
    const detalle = $(`.plan-detalle[data-i="${i}"]`).value.trim();
    if (estado === "terminado" && !detalle) { avisos.push(s.habilidad); estado = "en curso"; }
    perfil.planEstudio[s.habilidad] = { estado, detalle, fecha: new Date().toISOString() };
    if (estado === "terminado") {
      terminados++;
      const k = perfil.hechos.findIndex(h => h.requisito.toLowerCase() === s.habilidad.toLowerCase());
      const hecho = { requisito: s.habilidad, respuesta: detalle, tiene: "si", fecha: new Date().toISOString() };
      if (k >= 0) perfil.hechos[k] = hecho; else perfil.hechos.push(hecho);
    }
  });
  guardar();
  volver();
  const est = $("#m-plan-estado");
  if (est) est.textContent = `Avance guardado (${terminados} terminado${terminados === 1 ? "" : "s"}).` + (avisos.length ? ` Para marcar terminado escribe el detalle real: ${avisos.join(", ")}.` : "");
}

// ---------------------------------------------------------------- mi capacitación
// Junta en un solo lugar lo que conviene aprender: los puntos débiles del diagnóstico, el Top 5 de las ofertas
// y lo que el usuario agregó desde una oferta. Cada habilidad lleva cursos, certificación sugerida y su avance.
const NOMBRE_ORIGEN = { diagnostico: "Diagnóstico del CV", ofertas: "Top 5 de tus ofertas", oferta: "Agregada desde una oferta" };

function habilidadesCapacitacion() {
  const mapa = new Map();
  const extra = perfil.cursosCapacitacion || {};
  const agregar = (nombre, origen, datos = {}) => {
    const h = (nombre || "").trim();
    if (!h) return;
    const k = h.toLowerCase();
    const x = mapa.get(k) || { habilidad: h, origenes: [], por_que: "", certificacion_sugerida: "", cursos: [], aparece_en_ofertas: null };
    if (!x.origenes.includes(origen)) x.origenes.push(origen);
    if (!x.por_que && datos.por_que) x.por_que = datos.por_que;
    if (!x.certificacion_sugerida && datos.certificacion_sugerida) x.certificacion_sugerida = datos.certificacion_sugerida;
    if (x.aparece_en_ofertas == null && datos.aparece_en_ofertas != null) x.aparece_en_ofertas = datos.aparece_en_ofertas;
    for (const c of datos.cursos || []) if (c && c.url && !x.cursos.some(y => y.url === c.url)) x.cursos.push(c);
    mapa.set(k, x);
  };
  for (const s of (perfil.top5 && perfil.top5.lista) || []) agregar(s.habilidad, "ofertas", s);
  const d = perfil.diagnostico;
  if (d && d.json) {
    const cursosDiag = d.cursos || {};
    for (const n of d.json.negativos || []) {
      const ap = (n.aprender || "").trim();
      if (ap) agregar(ap, "diagnostico", { por_que: n.punto, ...(cursosDiag[ap.toLowerCase()] || {}) });
    }
  }
  for (const e of perfil.capacitacionExtra || []) agregar(e.habilidad, "oferta", { por_que: e.oferta ? `Lo pide la oferta: ${e.oferta}` : "" });
  // cursos encontrados desde esta vista
  for (const x of mapa.values()) {
    const c = extra[x.habilidad.toLowerCase()];
    if (c) agregar(x.habilidad, x.origenes[0], c);
  }
  // primero lo que está en curso, luego pendiente, al final lo terminado
  const orden = { "en curso": 0, pendiente: 1, terminado: 2 };
  const estado = h => ((perfil.planEstudio || {})[h] || {}).estado || "pendiente";
  return [...mapa.values()].sort((a, b) => orden[estado(a.habilidad)] - orden[estado(b.habilidad)]);
}

function vistaCapacitacion(param) {
  perfil.planEstudio ||= {};
  // Desde una oferta: «ver cursos» agrega la habilidad si todavía no está
  if (param) {
    const h = param.trim(), k = h.toLowerCase();
    if (h && !habilidadesCapacitacion().some(x => x.habilidad.toLowerCase() === k)) {
      perfil.capacitacionExtra ||= [];
      perfil.capacitacionExtra.push({ habilidad: h.slice(0, 120), oferta: "", fecha: new Date().toISOString() });
      guardar();
    }
  }
  const lista = habilidadesCapacitacion();
  const estadoDe = h => (perfil.planEstudio[h] || {}).estado || "pendiente";
  const cuenta = e => lista.filter(s => estadoDe(s.habilidad) === e).length;
  const sinCursos = lista.filter(s => estadoDe(s.habilidad) !== "terminado" && !ordenarCursos(s.cursos).length).length;
  app.innerHTML = `
  <section class="tarjeta">
    <h1>Mi capacitación</h1>
    <p class="nota">Todo lo que te conviene aprender, en un solo lugar: los puntos débiles del diagnóstico de tu CV, las habilidades que más
      piden tus ofertas y lo que agregues desde una oferta. Cada una trae cursos del fabricante, Udemy y Coursera, y la certificación sugerida.</p>
    ${lista.length ? `<ul class="cap-resumen">
      <li><strong>${cuenta("pendiente")}</strong> <span>pendientes</span></li>
      <li><strong>${cuenta("en curso")}</strong> <span>en curso</span></li>
      <li><strong>${cuenta("terminado")}</strong> <span>terminadas</span></li></ul>` : ""}
  </section>
  ${lista.length ? `<section class="tarjeta">
    ${sinCursos ? `<div class="acciones"><button class="secundario" id="c-buscar">Buscar cursos con IA</button>
      <span class="nota" id="c-buscar-estado">${sinCursos} habilidad${sinCursos === 1 ? "" : "es"} sin cursos todavía.</span></div>` : ""}
    <ol class="capacitacion">${lista.map((s, i) => {
      const a = perfil.planEstudio[s.habilidad] || {};
      const resaltar = param && s.habilidad.toLowerCase() === param.trim().toLowerCase();
      return `<li class="cap-item${resaltar ? " resaltado" : ""}" id="cap-${i}">
        <div class="cap-cab"><h3>${esc(s.habilidad)}</h3>
          <span class="cap-origenes">${s.origenes.map(o => `<span class="etiqueta-origen">${esc(NOMBRE_ORIGEN[o])}</span>`).join("")}</span></div>
        ${s.por_que ? `<p>${esc(s.por_que)}</p>` : ""}
        ${s.aparece_en_ofertas ? `<p class="nota">Aparece en ${esc(s.aparece_en_ofertas)} de tus ofertas.</p>` : ""}
        ${s.certificacion_sugerida ? `<p><strong>Certificación sugerida:</strong> ${esc(s.certificacion_sugerida)}</p>` : ""}
        <ul class="cursos">${ordenarCursos(s.cursos).map(c => `<li><span class="etiqueta-curso">${esc(NOMBRE_TIPO_CURSO[tipoCurso(c)])}</span>
          <a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.nombre)}</a>
          · ${esc(c.plataforma || "")} · ${c.gratis ? "gratis" : "de pago o suscripción"}</li>`).join("")}
          ${enlacesBusquedaCursos(s.habilidad, s.cursos)}</ul>
        <div class="plan-fila"><label class="campo"><span>Avance</span>
          <select data-i="${i}" class="plan-estado">${ESTADOS_PLAN.map(e => `<option ${(a.estado || "pendiente") === e ? "selected" : ""}>${e}</option>`).join("")}</select></label>
          <label class="campo"><span>Detalle real</span><input class="plan-detalle" data-i="${i}" value="${esc(a.detalle || "")}" placeholder="Ej. Curso de 30 h en Coursera, terminado en marzo 2027"></label></div>
        ${s.origenes.length === 1 && s.origenes[0] === "oferta" ? `<button class="secundario c-quitar" data-h="${esc(s.habilidad)}">Quitar de mi capacitación</button>` : ""}
      </li>`;
    }).join("")}</ol>
    <p class="nota">Al poner <strong>terminado</strong> con el detalle real (curso, certificación, fecha), se guarda como respuesta confirmada:
      entra en tus próximos CVs y puedes recalcular el match de tus ofertas.</p>
    <div class="acciones"><button class="primario" id="m-plan">Guardar avance</button>
      ${Object.values(perfil.planEstudio).some(v => v.estado === "terminado") ? `<button class="secundario" id="m-recalc">Recalcular el match de mis ofertas</button>` : ""}
      <span class="nota" id="m-plan-estado"></span></div>
  </section>` : `<section class="tarjeta">
    <h2>Todavía no hay nada que aprender</h2>
    <p>Para armar tu plan, entra a <a href="#/mejorar">Mejorar mi perfil</a> y pulsa «Revisar mi CV» o «Calcular brechas y Top 5».
      También puedes agregar una habilidad desde el análisis de cualquier oferta, con el enlace «ver cursos».</p>
  </section>`}`;
  if ($("#m-plan")) $("#m-plan").onclick = () => guardarPlan(lista, vistaCapacitacion);
  if ($("#m-recalc")) $("#m-recalc").onclick = () => recalcularMatch();
  if ($("#c-buscar")) $("#c-buscar").onclick = () => buscarCursosCapacitacion(lista);
  $$(".c-quitar").forEach(b => b.onclick = () => {
    const k = b.dataset.h.toLowerCase();
    perfil.capacitacionExtra = (perfil.capacitacionExtra || []).filter(e => e.habilidad.toLowerCase() !== k);
    guardar();
    vistaCapacitacion();
  });
  if (param) { const r = $(".cap-item.resaltado"); if (r) r.scrollIntoView({ behavior: "smooth", block: "center" }); }
}

async function buscarCursosCapacitacion(lista) {
  const btn = $("#c-buscar"), est = $("#c-buscar-estado");
  const estadoDe = h => ((perfil.planEstudio || {})[h] || {}).estado || "pendiente";
  const habilidades = lista.filter(s => estadoDe(s.habilidad) !== "terminado" && !ordenarCursos(s.cursos).length).map(s => s.habilidad).slice(0, 6);
  if (!habilidades.length) return;
  btn.disabled = true; est.textContent = `Buscando cursos para ${habilidades.length} habilidades (1-2 minutos)…`;
  try {
    const r = await llamarJSON({
      perfil, tarea: "cursos", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_TOP, maxTokens: 5000, herramientas: ["busqueda"],
      mensaje: P.promptCursos(habilidades), alGastar: gastar,
    });
    const res = (r.json && r.json.habilidades) || [];
    perfil.cursosCapacitacion ||= {};
    habilidades.forEach((h, i) => {
      const x = res.find(y => (y.habilidad || "").trim().toLowerCase() === h.toLowerCase()) || res[i];
      if (x) perfil.cursosCapacitacion[h.toLowerCase()] = { certificacion_sugerida: x.certificacion_sugerida || "", cursos: x.cursos || [] };
    });
    guardar();
    vistaCapacitacion();
  } catch (e) {
    manejarError(e);
    if ($("#c-buscar-estado")) $("#c-buscar-estado").textContent = "No se pudo buscar con IA. Usa los enlaces «Buscar más en» de cada habilidad.";
  } finally { if ($("#c-buscar")) $("#c-buscar").disabled = false; }
}

async function recalcularMatch() {
  const btn = $("#m-recalc"); btn.disabled = true;
  const est = $("#m-plan-estado");
  const lista = perfil.ofertas.filter(o => o.puntaje != null).slice(0, 120);
  try {
    for (let i = 0; i < lista.length; i += 12) {
      est.textContent = `Recalculando el match… ${i}/${lista.length}`;
      const lote = lista.slice(i, i + 12);
      const r = await llamarJSON({
        perfil, tarea: "ranking", modelo: perfil.modeloBusqueda, sistema: P.SISTEMA_RANKER, maxTokens: 3000, claves: ["ranking"],
        mensaje: P.promptRanking(perfil, lote) + "\n\nTen en cuenta también estas respuestas confirmadas del candidato:\n" + textoHechos(),
        alGastar: gastar,
      });
      for (const x of (r.json && r.json.ranking) || []) {
        const o = lote[x.i];
        if (o) Object.assign(o, { puntaje: x.puntaje, elegible: x.elegible, motivo: x.motivo });
      }
      guardar();
    }
    est.textContent = `Listo: ${lista.length} ofertas recalculadas. Míralas en «Buscar ofertas».`;
  } catch (e) { manejarError(e); est.textContent = ""; }
  finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- modo servicio: cuentas y plan
let cuentaCache = null;     // respuesta de /cuenta (plan, límites, uso)
let estadoInicio = "";      // "recuperar" | "confirmado" según el enlace con el que se abrió la página
const LIMITES_PLANES = { gratis: { cv: 2, analisis: 5, busqueda: 40 }, pro: { cv: 40, analisis: 100, busqueda: 1500 } };
const subirNube = r => S.subirRegistro(r);

function refrescarCuenta() {
  return S.cuenta().then(c => { cuentaCache = c; pintarCuenta(); return c; }).catch(e => { console.warn(e); return null; });
}

async function salirCuenta() {
  try { await A.esperarGuardado(); await S.esperarSubida(); } catch { /* sigue */ }
  S.cerrarSesion(); A.cerrarNube();
  cuentaCache = null; perfil = null;
  if (location.hash === "#/inicio") enrutar(); else ir("inicio");
}

async function arrancarServicio() {
  $("#pie-texto").textContent = "Tu perfil se guarda cifrado con tu contraseña. Cuando la IA trabaja con tu CV usamos servicios que no entrenan con tus datos.";
  const h = location.hash.replace(/^#/, "");
  if (/(^|&)error=/.test(h)) {
    const p = new URLSearchParams(h);
    history.replaceState(null, "", location.pathname + location.search);
    const vencido = /expired|invalid/i.test((p.get("error_code") || "") + (p.get("error_description") || ""));
    setTimeout(() => aviso(vencido ? "El enlace del correo venció o ya se usó. Pide uno nuevo." : "No se pudo usar el enlace del correo: " + (p.get("error_description") || "error"), "error"), 0);
  }
  const tipo = S.tomarSesionDelEnlace();
  if (tipo === "recovery") { estadoInicio = "recuperar"; A.cerrarNube(); return; }
  if (tipo) estadoInicio = "confirmado";
  if (!S.sesion()) { A.cerrarNube(); return; }
  const dek = await S.dekRecordada();
  if (!dek) { A.cerrarNube(); return; }   // la sesión sigue, pero hay que escribir la contraseña para abrir el perfil
  try {
    const reg = await S.leerRegistro();
    if (!reg) { A.cerrarNube(); return; }
    perfil = await A.abrirNube(reg, dek, subirNube);
    refrescarCuenta();
  } catch (e) { console.error(e); A.cerrarNube(); }
}

/** Con la sesión iniciada: abre (o crea) el perfil cifrado de la cuenta. */
async function abrirCuenta(contrasena) {
  let reg = await S.leerRegistro(), dek, codigo = null;
  if (reg) dek = await S.abrirConContrasena(reg, contrasena);
  else { const s = await S.crearSobre(contrasena); reg = s.registroBase; dek = s.dek; codigo = s.codigo; }
  await S.recordarDEK(dek);
  perfil = await A.abrirNube(reg, dek, subirNube);
  refrescarCuenta();
  estadoInicio = "";
  if (codigo) {
    perfil.email = perfil.email || (S.usuario() || {}).email || "";
    A.guardarPerfil(perfil);
    await A.esperarGuardado(); await S.esperarSubida();
    mostrarCodigo(codigo, true);
  } else ir(perfil.cvTexto ? "buscar" : "asistente");
}

function vistaInicioServicio() {
  const u = S.usuario();
  const abierto = perfil && perfil.id === A.ID_NUBE;
  app.innerHTML = `
  <section class="portada">
    <h1>Encuentra empleos que encajan contigo y adapta tu CV a cada uno</h1>
    <p class="entrada">CV Match busca ofertas remotas e internacionales para tu perfil, te dice qué tan bien encajas en cada una y
      te arma un CV adaptado a la oferta, <strong>sin inventar nada</strong>: lo que tu CV no dice, te lo pregunta.</p>
  </section>
  <section class="tarjeta cuenta-acceso">
    ${abierto ? `<h2>Hola de nuevo</h2><p>Tienes la sesión abierta como <strong>${esc(u && u.email)}</strong>.</p>
      <div class="acciones"><button class="primario" id="seguir">Continuar</button><button class="secundario" id="salir">Salir</button></div>`
    : estadoInicio === "recuperar" ? `
    <form id="f-recuperar" autocomplete="on">
      <h2>Nueva contraseña</h2>
      <p>Tu perfil está cifrado con tu contraseña, así que para abrirlo con una nueva necesitas el <strong>código de recuperación</strong> que guardaste al crear la cuenta.</p>
      <div class="rejilla">
        ${campoTexto("r-codigo", "Código de recuperación", "", { ph: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" })}
        <span></span>
        ${campoTexto("r-pass", "Nueva contraseña", "", { tipo: "password", auto: "new-password", ayuda: "Mínimo 10 caracteres." })}
        ${campoTexto("r-pass2", "Repite la contraseña", "", { tipo: "password", auto: "new-password" })}
      </div>
      <div class="acciones"><button class="primario" type="submit" id="r-guardar">Guardar nueva contraseña</button>
        <button class="mini" type="button" id="r-sin-codigo">Perdí también el código</button></div>
      <p class="nota" id="r-estado"></p>
    </form>`
    : `
    <form id="f-entrar" autocomplete="on">
      <h2>Entrar</h2>
      ${estadoInicio === "confirmado" ? `<p class="nota ok">Tu correo quedó confirmado. Escribe tu contraseña para entrar.</p>` : ""}
      ${campoTexto("e-email", "Correo", (u && u.email) || "", { tipo: "email", auto: "username" })}
      ${campoTexto("e-pass", "Contraseña", "", { tipo: "password", auto: "current-password" })}
      <div class="acciones"><button class="primario" type="submit" id="e-boton">Entrar</button>
        <button class="mini" type="button" id="e-olvide">Olvidé mi contraseña</button></div>
      <p class="nota" id="e-estado"></p>
      <p>¿Primera vez? <button class="mini" type="button" id="a-crear">Crear una cuenta gratis</button></p>
    </form>
    <form id="f-crear" autocomplete="on" hidden>
      <h2>Crear cuenta</h2>
      ${campoTexto("c-email", "Correo", "", { tipo: "email", auto: "username" })}
      <div class="rejilla">
        ${campoTexto("c-pass", "Contraseña", "", { tipo: "password", auto: "new-password", ayuda: "Mínimo 10 caracteres. Con ella se cifra tu perfil." })}
        ${campoTexto("c-pass2", "Repite la contraseña", "", { tipo: "password", auto: "new-password" })}
      </div>
      <label class="check"><input type="checkbox" id="c-acepto"> Acepto los <a href="terminos.html" target="_blank">términos</a> y la <a href="privacidad.html" target="_blank">política de privacidad</a>.</label>
      <div class="acciones"><button class="primario" type="submit" id="c-boton">Crear cuenta</button>
        <button class="secundario" type="button" id="a-entrar">Ya tengo cuenta</button></div>
      <p class="nota" id="c-estado"></p>
    </form>`}
  </section>
  <section class="pasos-info">
    <div><h3>1. Crea tu cuenta</h3><p>Gratis. La IA viene incluida: no necesitas claves ni tarjeta. El plan gratis alcanza para ${LIMITES_PLANES.gratis.cv} CVs adaptados y ${LIMITES_PLANES.gratis.busqueda} búsquedas web al mes.</p></div>
    <div><h3>2. Tu CV y tus áreas</h3><p>Subes tu CV en PDF o Word y eliges las áreas de trabajo y los países o modalidades que te interesan.</p></div>
    <div><h3>3. Buscar y adaptar</h3><p>Buscas ofertas en la web y en bolsas de empleo remoto, y generas un CV en Word o PDF para cada postulación. Con Pro (${esc(S.SERVICIO.precioProTexto)}) tienes ${LIMITES_PLANES.pro.cv} CVs al mes.</p></div>
  </section>
  <section class="nota-privacidad">
    <h3>Privacidad</h3>
    <p>Tu perfil (CV, respuestas y postulaciones) se cifra en tu navegador con tu contraseña antes de guardarse: ni nosotros podemos leerlo.
      Cuando la IA trabaja con tu CV usamos servicios de pago que no entrenan con tus datos. Por eso, si olvidas la contraseña, necesitas tu código de recuperación.</p>
    <p class="nota">¿Prefieres usar tus propias claves de IA y guardar todo solo en este navegador? <button class="mini" id="modo-local">Usar sin cuenta</button></p>
  </section>`;

  $("#modo-local").onclick = () => { S.elegirModoLocal(true); location.reload(); };
  if (abierto) {
    $("#seguir").onclick = () => ir(perfil.cvTexto ? "buscar" : "asistente");
    $("#salir").onclick = () => salirCuenta();
    return;
  }
  const estado = (id, texto, clase = "") => { const e = $(id); e.textContent = texto; e.className = "nota " + clase; };
  if (estadoInicio === "recuperar") {
    $("#f-recuperar").onsubmit = async ev => {
      ev.preventDefault();
      const codigo = $("#r-codigo").value, p1 = $("#r-pass").value, p2 = $("#r-pass2").value;
      if (p1.length < 10) return estado("#r-estado", "La contraseña debe tener al menos 10 caracteres.", "error");
      if (p1 !== p2) return estado("#r-estado", "Las contraseñas no coinciden.", "error");
      $("#r-guardar").disabled = true; estado("#r-estado", "Abriendo tu perfil con el código…");
      try {
        const reg = await S.leerRegistro();
        const email = (S.usuario() || {}).email;
        if (!reg) { await S.cambiarSecretoAuth(email, p1); await abrirCuenta(p1); return; }
        const dek = await S.abrirConCodigo(reg, codigo);
        const nuevo = await S.cambiarContrasena(reg, dek, email, p1);
        await S.recordarDEK(dek);
        perfil = await A.abrirNube(nuevo, dek, subirNube);
        estadoInicio = ""; refrescarCuenta();
        aviso("Listo: ya puedes entrar con tu nueva contraseña.");
        ir(perfil.cvTexto ? "buscar" : "asistente");
      } catch (e) { estado("#r-estado", e.message, "error"); }
      finally { if ($("#r-guardar")) $("#r-guardar").disabled = false; }
    };
    $("#r-sin-codigo").onclick = async () => {
      const p1 = $("#r-pass").value, p2 = $("#r-pass2").value;
      if (p1.length < 10 || p1 !== p2) return estado("#r-estado", "Primero escribe la nueva contraseña (mínimo 10 caracteres) en los dos campos.", "error");
      if (!confirm("Sin el código no hay forma de abrir tu perfil guardado: está cifrado con tu contraseña anterior.\n\nSi continúas, tu cuenta y tu plan se conservan, pero tu perfil (CV, respuestas y postulaciones) empieza de cero. ¿Continuar?")) return;
      try {
        const s = await S.crearSobre(p1);
        await S.subirRegistro(s.registroBase, true);
        await S.cambiarSecretoAuth((S.usuario() || {}).email, p1);
        await S.recordarDEK(s.dek);
        perfil = await A.abrirNube(s.registroBase, s.dek, subirNube);
        perfil.email = (S.usuario() || {}).email || "";
        A.guardarPerfil(perfil);
        estadoInicio = ""; refrescarCuenta();
        mostrarCodigo(s.codigo, true);
      } catch (e) { estado("#r-estado", e.message, "error"); }
    };
    return;
  }
  $("#a-crear").onclick = () => { $("#f-entrar").hidden = true; $("#f-crear").hidden = false; $("#c-email").value = $("#e-email").value; $("#c-email").focus(); };
  $("#a-entrar").onclick = () => { $("#f-crear").hidden = true; $("#f-entrar").hidden = false; };
  $("#f-entrar").onsubmit = async ev => {
    ev.preventDefault();
    const email = $("#e-email").value.trim(), pass = $("#e-pass").value;
    if (!email || !pass) return estado("#e-estado", "Escribe tu correo y tu contraseña.", "error");
    $("#e-boton").disabled = true; estado("#e-estado", "Entrando…");
    try { await S.entrar(email, pass); await abrirCuenta(pass); }
    catch (e) { estado("#e-estado", e.message, "error"); }
    finally { if ($("#e-boton")) $("#e-boton").disabled = false; }
  };
  $("#e-olvide").onclick = async () => {
    const email = $("#e-email").value.trim();
    if (!email) return estado("#e-estado", "Escribe tu correo y vuelve a tocar «Olvidé mi contraseña».", "error");
    try { await S.pedirRecuperacion(email); estado("#e-estado", `Si hay una cuenta con ${email}, te llegará un correo con un enlace. Ábrelo en este navegador y ten a mano tu código de recuperación.`, "ok"); }
    catch (e) { estado("#e-estado", e.message, "error"); }
  };
  $("#f-crear").onsubmit = async ev => {
    ev.preventDefault();
    const email = $("#c-email").value.trim(), p1 = $("#c-pass").value, p2 = $("#c-pass2").value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return estado("#c-estado", "Escribe un correo válido.", "error");
    if (p1.length < 10) return estado("#c-estado", "La contraseña debe tener al menos 10 caracteres.", "error");
    if (p1 !== p2) return estado("#c-estado", "Las contraseñas no coinciden.", "error");
    if (!$("#c-acepto").checked) return estado("#c-estado", "Para crear la cuenta acepta los términos y la política de privacidad.", "error");
    $("#c-boton").disabled = true; estado("#c-estado", "Creando tu cuenta…");
    try {
      const r = await S.registrar(email, p1);
      if (r.sesion) await abrirCuenta(p1);
      else estado("#c-estado", `Te enviamos un correo a ${email}. Abre el enlace para confirmar tu cuenta y luego entra aquí con tu contraseña.`, "ok");
    } catch (e) { estado("#c-estado", e.message, "error"); }
    finally { if ($("#c-boton")) $("#c-boton").disabled = false; }
  };
}

/** Muestra el código de recuperación (una sola vez). */
function mostrarCodigo(codigo, cuentaNueva) {
  $("#nav").hidden = true;
  app.innerHTML = `
  <section class="tarjeta codigo-recuperacion">
    <h1>Guarda tu código de recuperación</h1>
    <p>Tu perfil se cifra con tu contraseña y nosotros no la conocemos. Si la olvidas, este código es la <strong>única</strong> forma de recuperar tu perfil.
      Guárdalo en tu gestor de contraseñas o imprímelo. No lo volveremos a mostrar.</p>
    <p class="codigo" id="codigo">${esc(codigo)}</p>
    <div class="acciones">
      <button class="secundario" id="cod-copiar">Copiar</button>
      <button class="secundario" id="cod-bajar">Descargar como archivo</button>
    </div>
    <label class="check"><input type="checkbox" id="cod-ok"> Ya guardé mi código en un lugar seguro.</label>
    ${cuentaNueva ? `<h2>¿Ya usabas CV Match sin cuenta?</h2>
    <p class="nota">Puedes traer tu perfil exportado (archivo .json) y seguir donde ibas. Tus claves de IA no se copian: con la cuenta no hacen falta.</p>
    <div class="acciones"><label class="boton secundario">Traer un respaldo<input type="file" id="cod-imp" accept=".json" hidden></label></div>
    <div class="rejilla" id="cod-imp-pass" hidden>${campoTexto("cod-pass", "Contraseña del respaldo", "", { tipo: "password" })}<button class="secundario" id="cod-imp-ok">Importar</button></div>
    <p class="nota" id="cod-imp-estado"></p>` : ""}
    <div class="acciones"><button class="primario" id="cod-seguir" disabled>Continuar</button></div>
  </section>`;
  $("#cod-copiar").onclick = () => navigator.clipboard.writeText(codigo).then(() => aviso("Código copiado."), () => aviso("No se pudo copiar: selecciónalo y cópialo a mano.", "error"));
  $("#cod-bajar").onclick = () => descargar(new Blob([`CV Match — código de recuperación\nCuenta: ${(S.usuario() || {}).email || ""}\nCódigo: ${codigo}\n\nGuárdalo en un lugar seguro. Lo necesitas si olvidas tu contraseña.\n`], { type: "text/plain" }), "CVMatch_codigo_recuperacion.txt");
  $("#cod-ok").onchange = e => { $("#cod-seguir").disabled = !e.target.checked; };
  $("#cod-seguir").onclick = () => { pintarCuenta(); ir(perfil.cvTexto ? "buscar" : "asistente"); enrutar(); };
  if (cuentaNueva) conectarTraerRespaldo("#cod-imp", "#cod-imp-pass", "#cod-pass", "#cod-imp-ok", "#cod-imp-estado");
}

/** Importa un respaldo (.json) al perfil de la cuenta. */
function conectarTraerRespaldo(selArchivo, selCajaPass, selPass, selOk, selEstado) {
  let texto = null;
  const importar = async clave => {
    const est = $(selEstado);
    try {
      const { datos } = await A.leerRespaldo(texto, clave);
      perfil = Object.assign(A.perfilVacio(), datos, { id: A.ID_NUBE, apiKey: "", geminiKey: "", tavilyKey: "", propioKey: "", propioUrl: "", propioModelo: "", recordarClave: true });
      A.guardarPerfil(perfil);
      await A.esperarGuardado(); await S.esperarSubida();
      est.textContent = `Listo: se trajo el perfil de ${perfil.nombre || perfil.alias || "tu respaldo"} con ${perfil.historial.length} postulaciones.`; est.className = "nota ok";
      $(selCajaPass).hidden = true;
    } catch (e) { est.textContent = e.message; est.className = "nota error"; }
  };
  $(selArchivo).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    texto = await f.text(); e.target.value = "";
    if (A.respaldoCifrado(texto)) { $(selCajaPass).hidden = false; $(selPass).focus(); return; }
    importar();
  };
  $(selOk).onclick = ev => { ev.preventDefault(); importar($(selPass).value); };
}

function seccionCuentaNube() {
  const u = S.usuario() || {};
  return `<section class="tarjeta">
    <h2>Tu cuenta</h2>
    <p>Correo: <strong>${esc(u.email)}</strong>. Plan: <a href="#/plan">${cuentaCache && cuentaCache.plan === "pro" ? "Pro" : "gratis"}</a>.
      Tu perfil se guarda cifrado con tu contraseña.</p>
    <h3>Cambiar contraseña</h3>
    <div class="rejilla">
      ${campoTexto("n-pass", "Nueva contraseña", "", { tipo: "password", auto: "new-password", ayuda: "Mínimo 10 caracteres." })}
      ${campoTexto("n-pass2", "Repite la contraseña", "", { tipo: "password", auto: "new-password" })}
    </div>
    <div class="acciones">
      <button class="primario" id="n-cambiar">Cambiar contraseña</button>
      <button class="secundario" id="n-codigo">Generar un código de recuperación nuevo</button>
    </div>
    <p class="nota" id="n-estado"></p>
  </section>
  <section class="tarjeta">
    <h2>Respaldo y datos</h2>
    <p>Respuestas guardadas sobre tu experiencia: <strong>${perfil.hechos.length}</strong>.</p>
    <div class="acciones">
      <button class="secundario" id="exportar">Exportar respaldo</button>
      <label class="boton secundario">Traer un respaldo<input type="file" id="n-imp" accept=".json" hidden></label>
      <button class="secundario" id="ver-hechos">Ver mis respuestas guardadas</button>
      <button class="secundario" id="limpiar">Borrar ofertas encontradas</button>
      <button class="peligro" id="borrar-cuenta">Borrar mi cuenta</button>
    </div>
    <div class="rejilla" id="n-imp-pass" hidden>${campoTexto("n-imp-clave", "Contraseña del respaldo", "", { tipo: "password" })}<button class="secundario" id="n-imp-ok">Importar</button></div>
    <p class="nota" id="n-imp-estado"></p>
    <div id="hechos-lista"></div>
  </section>`;
}

function conectarCuentaNube() {
  const est = $("#n-estado");
  const u = S.usuario() || {};
  $("#n-cambiar").onclick = async () => {
    const p1 = $("#n-pass").value, p2 = $("#n-pass2").value;
    if (p1.length < 10) { est.textContent = "La contraseña debe tener al menos 10 caracteres."; est.className = "nota error"; return; }
    if (p1 !== p2) { est.textContent = "Las contraseñas no coinciden."; est.className = "nota error"; return; }
    est.textContent = "Cambiando…"; est.className = "nota";
    try {
      await A.esperarGuardado(); await S.esperarSubida();
      A.actualizarSobreNube(await S.cambiarContrasena(A.sobreNube(), A.llaveNube(), u.email, p1));
      $("#n-pass").value = $("#n-pass2").value = "";
      est.textContent = "Contraseña cambiada. Tu código de recuperación sigue sirviendo."; est.className = "nota ok";
    } catch (e) { est.textContent = e.message; est.className = "nota error"; }
  };
  $("#n-codigo").onclick = async () => {
    if (!confirm("¿Generar un código nuevo? El anterior dejará de servir.")) return;
    try {
      await A.esperarGuardado(); await S.esperarSubida();
      const r = await S.nuevoCodigo(A.sobreNube(), A.llaveNube());
      A.actualizarSobreNube(r.registro);
      mostrarCodigo(r.codigo, false);
    } catch (e) { est.textContent = e.message; est.className = "nota error"; }
  };
  $("#exportar").onclick = async () => {
    if (!confirm("El respaldo se descarga SIN cifrar (contiene tu CV y tus respuestas). Guárdalo en un lugar seguro. ¿Continuar?")) return;
    descargar(await A.exportarPerfil(perfil, false), `CVMatch_${nombreSeguro(perfil.nombre || "perfil")}_${new Date().toISOString().slice(0, 10)}.json`);
  };
  conectarTraerRespaldo("#n-imp", "#n-imp-pass", "#n-imp-clave", "#n-imp-ok", "#n-imp-estado");
  $("#ver-hechos").onclick = () => {
    const l = $("#hechos-lista");
    if (!perfil.hechos.length) { l.innerHTML = `<p class="nota">Aún no hay respuestas. Se guardan cuando respondes las preguntas al adaptar un CV.</p>`; return; }
    l.innerHTML = `<ul class="hechos">${perfil.hechos.map((h, i) => `<li><span class="estado-${esc(h.tiene)}">${esc(h.tiene)}</span>
      <strong>${esc(h.requisito)}</strong> ${esc(h.respuesta)} <button class="mini" data-i="${i}" title="Borrar">✕</button></li>`).join("")}</ul>`;
    $$("#hechos-lista .mini").forEach(x => x.onclick = () => { perfil.hechos.splice(+x.dataset.i, 1); guardar(); $("#ver-hechos").click(); });
  };
  $("#limpiar").onclick = () => {
    if (!confirm("¿Borrar la lista de ofertas encontradas? Tus postulaciones y CVs generados se conservan.")) return;
    perfil.ofertas = []; guardar(); aviso("Ofertas borradas.");
  };
  $("#borrar-cuenta").onclick = async () => {
    if (!confirm(`¿Borrar tu cuenta ${u.email}? Se borran tu perfil, tu CV, tus respuestas y tus postulaciones. No se puede deshacer.`)) return;
    if (prompt("Para confirmar, escribe tu correo:") !== u.email) { aviso("No coincide el correo: la cuenta no se borró.", "error"); return; }
    try { await S.borrarCuenta(); S.cerrarSesion(); A.cerrarNube(); perfil = null; cuentaCache = null; aviso("Tu cuenta fue borrada."); ir("inicio"); }
    catch (e) { manejarError(e); }
  };
}

async function vistaPlan() {
  app.innerHTML = `<section class="tarjeta"><h1>Mi plan</h1><p class="nota">Cargando tu uso…</p></section>`;
  const c = await refrescarCuenta();
  if (!c) { app.innerHTML = `<section class="tarjeta"><h1>Mi plan</h1><p class="nota error">No se pudo cargar tu plan. Revisa tu conexión e intenta de nuevo.</p></section>`; return; }
  const pro = c.plan === "pro", s = c.suscripcion || {};
  const filas = [["cv", "CVs adaptados"], ["analisis", "Análisis de ofertas y de tu CV"], ["busqueda", "Búsquedas web"], ["ia", "Consultas de IA en total"]];
  const nombreMes = new Date(c.mes + "-15").toLocaleDateString(locale, { month: "long", year: "numeric" });
  app.innerHTML = `
  <section class="tarjeta">
    <h1>Mi plan: ${pro ? "Pro" : "Gratis"}</h1>
    ${pro && s.estado === "past_due" ? `<p class="nota error">No se pudo cobrar la última renovación. Actualiza tu método de pago para no perder Pro.</p>` : ""}
    ${pro && s.periodo_fin ? `<p>${s.estado === "canceled" ? "Tu plan Pro termina:" : "Próxima renovación de tu plan Pro:"} <strong>${fecha(s.periodo_fin)}</strong></p>` : ""}
    <h2>Uso de ${esc(nombreMes)}</h2>
    <ul class="plan-uso">${filas.map(([k, n]) => {
      const usado = (c.uso && c.uso[k]) || 0, lim = (c.limites && c.limites[k]) || 0;
      return `<li><span>${n}</span><meter min="0" max="${lim}" value="${Math.min(usado, lim)}" ${usado >= lim ? 'class="lleno"' : ""}></meter><span>${usado} / ${lim}</span></li>`;
    }).join("")}</ul>
    <p class="nota">El uso se reinicia el primer día de cada mes.</p>
    ${pro ? `<div class="acciones">
      ${s.url_actualizar_pago ? `<a class="boton secundario" href="${esc(urlSegura(s.url_actualizar_pago))}" target="_blank" rel="noopener">Cambiar método de pago</a>` : ""}
      ${s.url_cancelar && s.estado !== "canceled" ? `<a class="boton secundario" href="${esc(urlSegura(s.url_cancelar))}" target="_blank" rel="noopener">Cancelar la suscripción</a>` : ""}
    </div><p class="nota">Pagos procesados por Paddle. Las facturas te llegan por correo.</p>` : ""}
  </section>
  ${pro ? "" : `<section class="tarjeta planes">
    <h2>Pásate a Pro</h2>
    <table class="tabla-planes"><thead><tr><th></th><th>Gratis</th><th>Pro · ${esc(S.SERVICIO.precioProTexto)}</th></tr></thead><tbody>
      <tr><td>CVs adaptados al mes</td><td>${LIMITES_PLANES.gratis.cv}</td><td>${LIMITES_PLANES.pro.cv}</td></tr>
      <tr><td>Análisis de ofertas y de tu CV</td><td>${LIMITES_PLANES.gratis.analisis}</td><td>${LIMITES_PLANES.pro.analisis}</td></tr>
      <tr><td>Búsquedas web al mes</td><td>${LIMITES_PLANES.gratis.busqueda}</td><td>${LIMITES_PLANES.pro.busqueda}</td></tr>
      <tr><td>Modelo para escribir tu CV</td><td>Rápido</td><td>El de mejor calidad</td></tr>
    </tbody></table>
    <div class="acciones"><button class="primario" id="pagar" ${S.SERVICIO.paddleToken && S.SERVICIO.paddlePrecioPro ? "" : "disabled"}>Pasarme a Pro</button></div>
    <p class="nota" id="pagar-estado">${S.SERVICIO.paddleToken ? "Pago seguro con Paddle (tarjeta o PayPal, según tu país). Cancelas cuando quieras." : "Los pagos todavía no están habilitados."}</p>
  </section>`}`;
  if ($("#pagar")) $("#pagar").onclick = async () => {
    const est = $("#pagar-estado");
    try {
      await S.pagarPro(() => {
        est.textContent = "¡Pago recibido! Activando tu plan Pro…"; est.className = "nota ok";
        let n = 0;
        const t = setInterval(async () => {
          const c2 = await refrescarCuenta();
          if ((c2 && c2.plan === "pro") || ++n > 20) { clearInterval(t); if (c2 && c2.plan === "pro") { aviso("Ya tienes Pro."); if (location.hash === "#/plan") vistaPlan(); } }
        }, 3000);
      });
    } catch (e) { est.textContent = e.message; est.className = "nota error"; }
  };
}

window.addEventListener("cvm-error-sync", e => aviso("No se pudo guardar tu perfil en la nube (" + e.detail + "). Se volverá a intentar con el próximo cambio.", "error"));
window.addEventListener("beforeunload", e => {
  if (S.activo() && S.hayPendiente()) { S.esperarSubida(); e.preventDefault(); e.returnValue = ""; }
});

// ---------------------------------------------------------------- arranque
iniciarIdioma();
await A.iniciar();
if (S.activo()) await arrancarServicio();
enrutar();
