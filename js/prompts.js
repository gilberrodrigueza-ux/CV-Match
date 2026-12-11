export const NOMBRE_IDIOMA = { es: "español", en: "inglés", pt: "portugués" };
// Prompts. Regla central: NUNCA inventar datos del candidato.

export const REGLA_NO_INVENTAR = `
REGLA ABSOLUTA — NO INVENTAR:
- Solo puedes usar información que aparezca en (a) el CV BASE o (b) los HECHOS CONFIRMADOS por el candidato.
- Prohibido inventar empresas, puestos, fechas, clientes, certificaciones, herramientas, cifras, porcentajes,
  tamaños de equipo, presupuestos o logros. Si una cifra no existe en las fuentes, NO la crees.
- Si un hecho confirmado dice "no" o "solo formación", respétalo exactamente (no lo conviertas en experiencia).
- Un curso nunca se presenta como certificación. Una certificación no obtenida no aparece como obtenida.
- Empresas, puestos oficiales y fechas se copian tal cual del CV base.
- Puedes reformular, reordenar, priorizar, usar sinónimos del mismo concepto y adoptar la terminología de la
  oferta SOLO cuando describe lo mismo que ya está respaldado.`;

export const ESTILO_HUMANO = `
ESTILO HUMANO (el CV no debe sonar generado por IA):
- Verbos concretos y variados; nada de "spearheaded", "leveraged", "orchestrated", "synergy", "cutting-edge",
  "dynamic", "passionate", "results-driven", "proven track record", ni sus equivalentes en español.
- Sin guiones largos (—) para unir ideas; usa comas o punto.
- Frases de longitud variada, sin la misma estructura repetida en todos los bullets.
- Nada de adjetivos vacíos; deja que los hechos hablen.`;

/** Bloque fijo con el CV: se envía como contexto en caché para el análisis y la redacción. */
export function contextoCV(p) {
  return `=== CV BASE DEL CANDIDATO (fuente de verdad) ===\n${p.cvTexto}\n=== FIN DEL CV BASE ===`;
}

export function hoy() { return new Date().toISOString().slice(0, 10); }

export function reglaElegibilidad(p) {
  const m = new Set(p.modalidades || []);
  const ok = [];
  if (m.has("remoto_mundial")) ok.push(`puestos 100 % remotos que contraten desde cualquier país o explícitamente desde ${p.pais}`);
  if (m.has("remoto_region")) ok.push(`puestos 100 % remotos abiertos a la región ${p.region || "LATAM"} (que incluye ${p.pais})`);
  if (m.has("mi_pais")) ok.push(`puestos ubicados en ${p.pais} (presencial, híbrido o remoto)`);
  if (m.has("otros_paises") && (p.paisesDestino || []).length) ok.push(`puestos presenciales o híbridos en ${p.paisesDestino.join(", ")} (acepta reubicarse)`);
  if (!ok.length) ok.push(`puestos 100 % remotos que contraten desde ${p.pais}`);
  return `El candidato vive en ${p.ciudad ? p.ciudad + ", " : ""}${p.pais || "(país no indicado)"}.
Solo le sirven: ${ok.map((x, i) => `(${String.fromCharCode(97 + i)}) ${x}`).join("; ")}.
NO es elegible si: el remoto está restringido a otro país o región que no incluye ${p.pais} (ej. "US only",
"must reside in EU", "Canada only"), exige residencia/permiso de trabajo de otro país que el candidato no tiene,
o es presencial/híbrido en un lugar que no está en la lista anterior.
Sé ESTRICTO: "elegible": true SOLO si hay evidencia de que acepta candidatos desde ${p.pais || "su país"}: lo menciona a él,
a su región (${p.region || "LATAM"}) o a países de esa región, dice "worldwide"/"anywhere"/"cualquier país", o la fuente es un portal
de empleo solo de esa región (por ejemplo Get on Board para Latinoamérica) y el texto no limita a otro país. Una restricción
concreta en el texto ("desde cualquier lugar de Colombia", "residir en México", "US only", contrato o beneficios locales de
otro país) manda sobre la etiqueta "LATAM" o "Remoto": eso es false. Si la oferta dice solo "Remote" sin decir
desde dónde, o la empresa contrata en otro país, usa false con el motivo "No indica que acepte candidatos desde ${p.pais || "tu país"}".`;
}

// ---------- Lectura inicial del CV ----------
export const SISTEMA_LECTOR = `Eres un asistente que lee CVs y extrae datos con precisión. No inventas nada: si un dato
no aparece, lo dejas vacío. Respondes SOLO con JSON válido.`;

export function promptLeerCV(cv, campos) {
  return `Lee este CV y devuelve sus datos.

=== CV ===
${cv}

Campos profesionales disponibles (elige el que mejor encaje): ${campos}

Devuelve SOLO este JSON:
{
  "nombre": "", "email": "", "telefono": "", "linkedin": "", "ciudad": "", "pais": "",
  "anos_experiencia": 0,
  "seniority": "junior|semi-senior|senior|lead|gerencia|dirección",
  "idiomas": "idiomas y nivel tal como aparecen, ej. Español nativo, Inglés C1",
  "campo_sugerido": "id del campo",
  "resumen": "resumen de 80-120 palabras del perfil: roles, años, tecnologías/herramientas, industrias, certificaciones y logros clave, solo con datos del CV"
}`;
}

// ---------- Búsqueda web de ofertas ----------
export const SISTEMA_BUSCADOR = `Eres un investigador del mercado laboral internacional. Usas la búsqueda web para encontrar
ofertas de empleo REALES y VIGENTES. Nunca inventas ofertas, empresas ni enlaces: cada oferta que devuelves debe
venir de un resultado de búsqueda que hayas visto, con su enlace directo. Respondes SOLO con JSON válido.`;

// Bolsas locales por país (para buscar "remoto desde <país>" y empleos en el país).
const PORTALES_PAIS = {
  "costa rica": "cr.computrabajo.com, elempleo.com/cr, empleos.net, tecoloco.co.cr, cr.linkedin.com, CINDE (cinde.org) y los portales de las empresas de zona franca",
  "mexico": "mx.computrabajo.com, occ.com.mx, bumeran.com.mx, mx.linkedin.com", "méxico": "mx.computrabajo.com, occ.com.mx, bumeran.com.mx, mx.linkedin.com",
  "colombia": "co.computrabajo.com, elempleo.com, magneto365.com, co.linkedin.com",
  "argentina": "zonajobs.com.ar, bumeran.com.ar, ar.computrabajo.com", "chile": "laborum.cl, chiletrabajos.cl, cl.computrabajo.com",
  "perú": "bumeran.com.pe, pe.computrabajo.com", "peru": "bumeran.com.pe, pe.computrabajo.com",
  "panamá": "konzerta.com, pa.computrabajo.com", "panama": "konzerta.com, pa.computrabajo.com",
};
// Plataformas que contratan profesionales de Latinoamérica para empresas de EE. UU. y Europa, en remoto.
const PLATAFORMAS_REMOTO_LATAM = "Get on Board, Torre, Revelo, BairesDev, Turing, Arc.dev, Howdy, Near, Terminal, Toptal y Remote.com";

export function portalesDe(pais) { return PORTALES_PAIS[(pais || "").trim().toLowerCase()] || ""; }

export function promptBuscar(p, area, modalidadesTexto, extra = "") {
  const idioma = ({ es: "solo ofertas en español", en: "solo ofertas en inglés", pt: "solo ofertas en portugués", todos: "ofertas en español, inglés o portugués" })[p.idiomaOfertas] || "ofertas en español o inglés";
  return `Busca ofertas de empleo publicadas recientemente (últimas 4 semanas; hoy es ${hoy()}) para este candidato.

ÁREA A BUSCAR: ${area.nombre}
Títulos y términos típicos: ${area.consulta}
Nivel del candidato: ${p.seniority || "no indicado"}
Resumen del candidato: ${p.resumenCV || "(sin resumen)"}
Dónde puede trabajar:
${reglaElegibilidad(p)}
Modalidades buscadas: ${modalidadesTexto}
Idioma: ${idioma}.
${p.excluir ? "Excluye ofertas que mencionen en el título: " + p.excluir : ""}
${p.salarioMinimo ? "Salario mínimo deseado (si la oferta lo indica): " + p.salarioMinimo : ""}

Cómo buscar (máximo 6 búsquedas):
- Prioriza páginas de la oferta en sí: portales de empleo de las empresas y ATS (Greenhouse, Lever, Workable, Ashby,
  SmartRecruiters, Workday, BambooHR), LinkedIn Jobs, Indeed, Glassdoor, Computrabajo, Bumeran, Get on Board,
  We Work Remotely, Remote OK, Working Nomads, Himalayas, Remote.co${portalesDe(p.pais) ? ` y bolsas de ${p.pais}: ${portalesDe(p.pais)}` : " y bolsas locales del país"}.
- Para remoto usa términos como "remote", "remoto", "work from anywhere", "${p.region || "LATAM"}" y el país del candidato.
- Si busca remoto, haz AL MENOS UNA búsqueda que combine el puesto con "remote" y "${p.pais}" (ej. "${(area.consulta || area.nombre).split(/\s+OR\s+/i)[0]} remote ${p.pais}"),
  y otra con "remote LATAM" o "Latin America". Incluye plataformas que contratan desde Latinoamérica: ${PLATAFORMAS_REMOTO_LATAM}.${extra ? "\n" + extra : ""}
- Descarta páginas de listados genéricos sin una oferta concreta, de más de 6 semanas, y ofertas cerradas: las que dicen
  "No longer accepting applications", "ya no acepta solicitudes", "position filled", "expirada" o similar.
- Descarta lo que claramente NO sea elegible según las reglas de dónde puede trabajar.

Devuelve SOLO este JSON (máximo 8 ofertas, las más relevantes primero; [] si no encontraste ninguna real):
{"ofertas": [{
  "titulo": "", "empresa": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
  "restriccion_remoto": "desde qué países/regiones se puede trabajar, según TODO el texto (ej. 'solo Colombia' si dice 'desde cualquier lugar de Colombia', aunque la etiqueta diga LATAM)",
  "url": "enlace directo a la oferta", "fuente": "sitio donde está publicada",
  "fecha": "fecha de publicación si aparece", "salario": "", "idioma": "es|en|pt",
  "resumen": "2-3 frases con responsabilidades y requisitos clave"
}]}`;
}

// ---------- Leer resultados de Tavily ----------
export const SISTEMA_LECTOR_RESULTADOS = `Lees resultados de un buscador web y extraes SOLO ofertas de empleo concretas y vigentes
que aparezcan en ellos. Nunca inventas ofertas, empresas ni enlaces: cada oferta debe corresponder a uno de los
resultados, con su mismo enlace. Respondes SOLO con JSON válido.`;

export function promptLeerResultados(p, area, resultados) {
  const lista = resultados.map((r, i) => `[${i}] ${r.titulo}\nURL: ${r.url}${r.fecha ? "\nFecha: " + r.fecha : ""}\n${r.contenido}`).join("\n\n");
  return `Hoy es ${hoy()}. Estos son resultados de búsqueda para el área "${area.nombre}".

Nivel buscado: ${p.seniority || "?"}
Dónde puede trabajar:
${reglaElegibilidad(p)}
${p.excluir ? "Descarta títulos que contengan: " + p.excluir : ""}

RESULTADOS:
${lista}

Extrae las ofertas de empleo concretas (una página de UNA vacante, o un listado donde se identifique claramente
un puesto y una empresa). Descarta: artículos, listados genéricos sin puesto concreto, ofertas cerradas (las que dicen
"No longer accepting applications", "ya no acepta solicitudes", "position filled", "expirada" o similar), de más
de 6 semanas, o que claramente no sean elegibles para el candidato.

Devuelve SOLO este JSON (el campo "r" es el número del resultado de donde sale la oferta):
{"ofertas": [{"r": 0, "titulo": "", "empresa": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
  "restriccion_remoto": "", "fuente": "sitio", "fecha": "", "salario": "", "resumen": "2 frases con lo principal"}]}
En "restriccion_remoto" pon desde qué países o regiones se puede trabajar según TODO el texto del resultado: si dice
"desde cualquier lugar de Colombia" o "must reside in Mexico", escribe "solo Colombia" / "solo México" aunque la etiqueta diga LATAM.
Si el resultado menciona una restricción de país, inclúyela también en el "resumen".`;
}

// ---------- Ranking rápido ----------
export const SISTEMA_RANKER = `Eres un reclutador que hace un primer filtro rápido de ofertas para un candidato.
Eres realista: no infles puntajes. Respondes SOLO con JSON válido.`;

export function promptRanking(p, ofertas) {
  const lista = ofertas.map((o, i) => `[${i}] ${o.titulo} — ${o.empresa} — ${o.ubicacion || ""} (${o.modalidad || "?"}${o.restriccion_remoto ? "; " + o.restriccion_remoto : ""}) — fuente: ${o.fuente || "?"}
${(o.resumen || o.descripcion || "").slice(0, 700)}`).join("\n\n");
  return `Perfil del candidato:
${p.resumenCV || p.cvTexto.slice(0, 3000)}
Nivel: ${p.seniority || "?"} · Idiomas: ${p.idiomas || "?"}
Áreas que busca: ${[...(p.areas || []), ...(p.areasPropias || []).map(a => typeof a === "string" ? a : a.nombre)].join(", ")}

${reglaElegibilidad(p)}

Ofertas:
${lista}

Para cada oferta:
- "puntaje" 0-100: qué tan bien encaja el perfil (requisitos principales, nivel, industria). 80+ = muy buen
  encaje, 60-79 = encaje razonable con brechas, <60 = poco encaje.
- "elegible": true o false según las reglas de dónde puede trabajar (en la duda, false).
- "motivo": una frase corta (máximo 20 palabras) en español.

Devuelve SOLO: {"ranking": [{"i": 0, "puntaje": 0, "elegible": true, "motivo": ""}]}`;
}

// ---------- Análisis detallado ----------
export const SISTEMA_RECLUTADOR = `Eres un reclutador senior de la empresa que publica la oferta. Evalúas CVs con
criterio exigente y realista. Respondes SIEMPRE en JSON válido, con textos explicativos en español.` + REGLA_NO_INVENTAR;

export function promptAnalisis(p, jd, hechos) {
  return `Analiza mi CV contra esta oferta.

=== OFERTA ===
${jd}

=== CV BASE ===
(Está al inicio de tus instrucciones, en "CV BASE DEL CANDIDATO".)

=== HECHOS CONFIRMADOS POR EL CANDIDATO (cuentan como evidencia, pero NO están escritos en el CV) ===
${hechos || "(ninguno)"}

=== DÓNDE PUEDE TRABAJAR ===
${reglaElegibilidad(p)}

Tareas:
1. Puntuación de match sobre 100 del CV TAL COMO ESTÁ ESCRITO, con esta rúbrica fija (súmala):
   - obligatorios (0-50): proporción de requisitos obligatorios cumplidos × 50 (cumple = 1, parcial = 0.5)
   - deseables (0-20): proporción de requisitos deseables cumplidos × 20
   - seniority (0-15): ajuste de años, nivel y alcance. Estar sobrecalificado NO resta.
   - industria (0-15): experiencia en la misma industria o tipo de entorno.
2. Las 5 palabras clave más importantes de la oferta que FALTAN en el CV (términos que un ATS buscaría).
3. Las 3 red flags que un reclutador detectaría en menos de 10 segundos.
4. Requisitos de la oferta (máximo 15, los más importantes) con su estado considerando CV + hechos confirmados:
   "cumple" (está en el CV), "cumple_por_hecho" (lo confirmó el candidato), "parcial",
   "no_tiene_confirmado" (el candidato confirmó que NO lo tiene), "no_aparece" (no hay evidencia: hay que preguntar).
   Para "no_aparece" y "parcial" sin hecho confirmado, redacta una pregunta corta y concreta para el candidato.
5. Requisitos eliminatorios (años mínimos, título, certificación obligatoria, idioma, residencia o permiso de trabajo,
   zona horaria, disponibilidad, viajes, presencialidad): si el candidato cumple "si", "no" o "desconocido".
6. Elegibilidad según DÓNDE PUEDE TRABAJAR (true/false/null) y por qué.
7. Máximo 6 sugerencias concretas para subir el match.

Textos breves: "evidencia" y "pregunta" de máximo 20 palabras.

Devuelve SOLO este JSON:
{
  "empresa": "", "puesto": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
  "idioma_oferta": "es|en|pt",
  "elegible": true, "motivo_elegibilidad": "",
  "puntuacion": 0,
  "desglose": {"obligatorios": 0, "deseables": 0, "seniority": 0, "industria": 0},
  "justificacion": "",
  "eliminatorios": [{"requisito": "", "cumple": "si|no|desconocido", "detalle": ""}],
  "palabras_clave_faltantes": [""],
  "red_flags": [{"flag": "", "como_corregir": ""}],
  "requisitos": [{"requisito": "", "tipo": "obligatorio|deseable", "estado": "", "evidencia": "", "pregunta": ""}],
  "sugerencias": [""]
}`;
}

// ---------- Reescritura del CV ----------
export const SISTEMA_REDACTOR = `Eres un redactor experto de CVs para el mercado internacional y conoces cómo filtran los ATS
(Workday, Greenhouse, Lever, Taleo, iCIMS). Escribes bullets con la lógica XYZ (qué lograste, cómo se midió, cómo lo
hiciste) con redacción natural, nunca con la plantilla literal. Respondes SIEMPRE en JSON válido.` + REGLA_NO_INVENTAR + ESTILO_HUMANO;

export const ESQUEMA_CV = `{
  "nombre": "", "titular": "", "contacto": "",
  "perfil": "",
  "competencias": [""],
  "experiencia": [{"empresa": "", "puesto": "", "ubicacion": "", "fechas": "", "bullets": [""]}],
  "habilidades": [{"categoria": "", "items": ""}],
  "certificaciones": [""],
  "educacion": [""],
  "idiomas": [""]
}`;

export function promptReescritura(p, jd, analisis, hechos, idioma, paginas) {
  return `Adapta mi CV a esta oferta.

=== OFERTA ===
${jd}

=== ANÁLISIS DEL RECLUTADOR ===
Palabras clave faltantes: ${(analisis.palabras_clave_faltantes || []).join(", ")}
Red flags: ${(analisis.red_flags || []).map(r => r.flag).join("; ")}
Sugerencias: ${(analisis.sugerencias || []).join("; ")}

=== CV BASE (fuente de verdad) ===
(Está al inicio de tus instrucciones, en "CV BASE DEL CANDIDATO".)

=== HECHOS CONFIRMADOS POR EL CANDIDATO (fuente de verdad adicional) ===
${hechos || "(ninguno)"}

=== DATOS DE CONTACTO ACTUALES (úsalos si el CV no los trae) ===
${[p.nombre, p.email, p.telefono, p.linkedin, [p.ciudad, p.pais].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}

Instrucciones:
- Idioma del CV final: ${NOMBRE_IDIOMA[idioma] || "español"} (el mismo idioma de la oferta).
- Incluye las palabras clave faltantes SOLO si están respaldadas por el CV o los hechos confirmados; si no,
  repórtalas en "palabras_clave_no_incluidas".
- Elimina o neutraliza las red flags sin mentir (reordenar, reenfocar, aclarar, quitar ruido).
- Bullets con lógica XYZ en redacción natural y variada. Las métricas solo pueden ser las que existen en las
  fuentes; si no hay cifra, usa un resultado verificable cualitativo.
- Prioriza lo relevante para la oferta: bullets más relevantes primero; recorta lo irrelevante.
- Ajusta titular, perfil, competencias y habilidades a la terminología de la oferta (sin inventar).
- Mantén nombre y contacto EXACTOS. Títulos oficiales de puestos tal cual.
- Roles terminados hace más de 15 años que no aporten a esta oferta se condensan en una sola entrada
  "${({ en: "Earlier Experience", pt: "Experiência anterior" })[idioma] || "Experiencia previa"}" al final. Nunca condenses el rol actual ni uno reciente.
- Experiencia en orden cronológico inverso. Cada rol aparece una sola vez.
- Longitud objetivo: máximo ${paginas} páginas.
- Copia certificaciones y educación tal cual (puedes reordenarlas por relevancia).
- Si la oferta es remota internacional, indica en el contacto la ciudad y el país del candidato.

Devuelve SOLO este JSON:
{
  "cv": ${ESQUEMA_CV},
  "palabras_clave_incluidas": [""],
  "palabras_clave_no_incluidas": [{"palabra": "", "motivo": ""}],
  "cambios": [""]
}`;
}

// ---------- Carta de presentación ----------
export const SISTEMA_CARTA = `Escribes cartas de presentación breves, concretas y humanas. Sin frases hechas ni
exageraciones. Solo usas hechos del CV y de los hechos confirmados.` + REGLA_NO_INVENTAR + ESTILO_HUMANO;

export function promptCarta(p, jd, cvJson, idioma) {
  return `Escribe una carta de presentación de 180-250 palabras en ${NOMBRE_IDIOMA[idioma] || "español"} para esta oferta.

=== OFERTA ===
${jd.slice(0, 8000)}

=== CV ADAPTADO ===
${JSON.stringify(cvJson)}

Estructura: por qué este puesto y esta empresa (concreto, sin adular), 2-3 logros del CV que responden a lo que
piden, disponibilidad y cierre breve. Sin encabezado de dirección postal. Firma con el nombre del candidato.
Devuelve SOLO el texto de la carta.`;
}

// ---------- Extraer una oferta desde un enlace ----------
export const SISTEMA_EXTRACTOR = `Lees páginas de ofertas de empleo y extraes el texto completo de la oferta sin
resumir ni inventar. Respondes SOLO con JSON válido.`;

export function promptExtraer(url) {
  return `Abre esta oferta de empleo con tu herramienta para leer páginas web y extrae su contenido: ${url}

Devuelve SOLO:
{"titulo": "", "empresa": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
 "descripcion": "texto completo de la oferta: responsabilidades, requisitos, deseables, beneficios, ubicación/restricciones",
 "cerrada": false, "accesible": true}
"cerrada" es true si la página dice que la oferta ya no recibe postulaciones (cerrada, expirada, puesto cubierto).
Si la página no se puede abrir o no contiene una oferta, devuelve {"accesible": false}.`;
}

export function promptExtraerTexto(url, texto) {
  return `Este es el texto de la página ${url}. Extrae la oferta de empleo (ignora menús, avisos de cookies,
botones, ofertas "similares" y el resto de la página).

Devuelve SOLO:
{"titulo": "", "empresa": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
 "descripcion": "texto completo de la oferta: responsabilidades, requisitos, deseables, beneficios, ubicación/restricciones",
 "cerrada": false, "accesible": true}
"cerrada" es true si la página dice que la oferta ya no recibe postulaciones (cerrada, expirada, puesto cubierto).
Si el texto no contiene la oferta (por ejemplo, solo una pantalla de inicio de sesión), devuelve {"accesible": false}.

TEXTO DE LA PÁGINA:
${texto}`;
}

export function promptBuscarOferta(o) {
  return `No se pudo abrir esta oferta: ${o.url}
Puesto: ${o.titulo || "?"} · Empresa: ${o.empresa || "?"} · Ubicación: ${o.ubicacion || "?"}

Búscala en internet: la misma oferta suele estar publicada en el portal de empleo de la empresa (Workday, Greenhouse,
Lever, SmartRecruiters, su página de carreras) o en otras bolsas. Ábrela y extrae su texto. Debe ser la MISMA oferta
(mismo puesto, empresa y ciudad); si no la encuentras con certeza, no uses otra parecida.

Devuelve SOLO:
{"titulo": "", "empresa": "", "ubicacion": "", "modalidad": "remoto|hibrido|presencial|desconocido",
 "descripcion": "texto completo de la oferta", "url_encontrada": "", "cerrada": false, "accesible": true}
"cerrada" es true si la oferta ya no recibe postulaciones.
Si no la encuentras, devuelve {"accesible": false}.`;
}

// ---------- Mejorar mi perfil: diagnóstico del CV ----------
export const SISTEMA_DIAGNOSTICO = `Eres un reclutador senior y coach de carrera. Revisas un CV con ojo crítico y honesto, como lo
haría un reclutador en sus primeros 30 segundos y un ATS. Señalas puntos negativos concretos y cómo corregirlos.
Respondes SIEMPRE en JSON válido, en español.` + REGLA_NO_INVENTAR;

export function promptDiagnostico(p, hechos) {
  const areas = [...(p.areas || []), ...(p.areasPropias || []).map(a => typeof a === "string" ? a : a.nombre)].join(", ");
  return `Revisa el CV BASE (al inicio de tus instrucciones) para los puestos que busca el candidato.

Puestos y áreas que busca: ${areas || "(no indicadas)"}
Nivel: ${p.seniority || "?"} · Dónde quiere trabajar: ${reglaElegibilidad(p).split("\n")[1] || ""}

Hechos que el candidato confirmó (no están en el CV, pero son ciertos):
${hechos || "(ninguno)"}

Evalúa:
1. Puntos fuertes (máximo 5): lo que un reclutador valoraría de inmediato.
2. Puntos negativos (máximo 8), ordenados por gravedad: lo que hace que lo descarten o lo subestimen. Ejemplos:
   logros sin resultado verificable, perfil genérico, títulos que no coinciden con los puestos que busca, CV demasiado largo
   o desordenado, tecnologías o certificaciones desactualizadas al frente, falta de palabras clave del mercado, huecos o
   saltos sin explicar, idioma, formato poco legible para ATS (tablas, columnas, gráficos), datos de contacto incompletos.
   Para cada uno: qué es, por qué perjudica y cómo corregirlo SIN inventar (reordenar, aclarar, quitar, o qué dato real
   debería agregar el candidato si lo tiene). Si ese punto se cierra estudiando (una tecnología, norma, certificación o
   idioma que el mercado pide y el candidato no muestra), pon en "aprender" el nombre corto de lo que debe aprender
   (ej. "Kubernetes", "PMP", "NFPA 70E", "Inglés C1"); si se corrige solo editando el CV, déjalo vacío.
3. Mejoras rápidas (máximo 6): cambios concretos que puede hacer hoy.
4. Palabras clave del mercado para sus áreas que NO aparecen en el CV (máximo 10). Son para que el candidato revise si
   realmente las tiene: no las afirmes como suyas.
5. Una calificación global de 0 a 100 de qué tan competitivo es el CV para esos puestos, y una frase que la justifique.

Devuelve SOLO este JSON:
{"calificacion": 0, "resumen": "", "fuertes": [""],
 "negativos": [{"punto": "", "gravedad": "alta|media|baja", "por_que": "", "como_corregir": "", "aprender": ""}],
 "mejoras_rapidas": [""], "palabras_clave_faltantes": [""]}`;
}

// ---------- Mejorar mi perfil: brechas por oferta (en lotes) ----------
export const SISTEMA_BRECHAS = `Eres un reclutador técnico. Comparas los requisitos de cada oferta contra el CV BASE del candidato
(al inicio de tus instrucciones) y sus respuestas confirmadas, y dices con honestidad qué cumple y qué no.
Respondes SIEMPRE en JSON válido.`;

export function promptBrechasLote(ofertas, hechos) {
  const lista = ofertas.map((o, i) => `[${i}] ${o.titulo} — ${o.empresa}\n${(o.descripcion || o.resumen || "").slice(0, 3500)}`).join("\n\n---\n\n");
  return `Respuestas confirmadas del candidato (lo que tiene y no tiene, aunque no esté en el CV):
${hechos || "(ninguna)"}

OFERTAS:
${lista}

Para CADA oferta, lista hasta 10 requisitos concretos (tecnologías, plataformas, herramientas, certificaciones, normas,
prácticas, idiomas, años de experiencia en algo específico). No incluyas cosas blandas genéricas ("buena comunicación").
Para cada uno: "habilidad" = nombre corto y estándar (ej. "Kubernetes", "AWS", "PMP", "NFPA 70E", "Inglés C1"),
"tipo" = obligatorio o deseable, "estado" = cumple (está en el CV o confirmado), parcial, o falta.

Devuelve SOLO este JSON: {"ofertas": [{"i": 0, "requisitos": [{"habilidad": "", "tipo": "obligatorio", "estado": "falta"}]}]}`;
}

// ---------- Mejorar mi perfil: Top 5 habilidades ----------
export const SISTEMA_TOP = `Eres un mentor de carrera. Agrupas habilidades sinónimas y priorizas qué aprender según la demanda
real observada en las ofertas. Respondes SIEMPRE en JSON válido en español.`;

export function promptTop5(brechas, hechos, conBusqueda) {
  return `Estas son las brechas (requisitos que el candidato NO cumple o cumple en parte) detectadas al comparar ofertas
relevantes contra su CV, con su peso (obligatorio > deseable; más peso en ofertas donde casi encaja) y en cuántas ofertas
aparecen ("decisiva" = obligatoria en una oferta donde su match es 60-85: cerrarla lo vuelve candidato fuerte):
${brechas}

Hechos confirmados del candidato (para no recomendar lo que ya domina):
${hechos || "(ninguno)"}

Agrupa sinónimos (ej. "K8s", "Kubernetes", "AKS" → "Kubernetes") y devuelve el TOP 5 de habilidades que debe aprender,
ordenadas por impacto en su empleabilidad.
${conBusqueda ? `Para cada habilidad usa la búsqueda web (máximo 2 búsquedas por habilidad) para encontrar cursos CONCRETOS y vigentes,
uno de cada tipo cuando exista:
- "fabricante": la formación oficial del fabricante o del organismo que certifica (ej. Microsoft Learn, AWS Skill Builder,
  Google Cloud Skills Boost, Cisco, Red Hat, Linux Foundation, HashiCorp, PMI, NFPA, ASHRAE, IFMA, Uptime Institute).
- "udemy": un curso de udemy.com.
- "coursera": un curso, certificado profesional o especialización de coursera.org.
Solo incluye URLs que viste en los resultados de búsqueda y que lleven al curso, no a una búsqueda.` : `No incluyas URLs de cursos (deja "cursos" vacío).`}

Devuelve SOLO este JSON:
{"top5": [{"habilidad": "", "aparece_en_ofertas": 0, "por_que": "", "certificacion_sugerida": "",
  "cursos": [{"tipo": "fabricante|udemy|coursera|otro", "nombre": "", "plataforma": "", "url": "", "gratis": true}]}]}`;
}

// ---------- Cursos para puntos débiles del diagnóstico ----------
export function promptCursos(habilidades) {
  return `El candidato debe aprender o reforzar estas habilidades:
${habilidades.map(h => "- " + h).join("\n")}

Para cada habilidad usa la búsqueda web (máximo 2 búsquedas por habilidad) para encontrar cursos CONCRETOS y vigentes,
uno de cada tipo cuando exista:
- "fabricante": la formación oficial del fabricante o del organismo que certifica (ej. Microsoft Learn, AWS Skill Builder,
  Google Cloud Skills Boost, Cisco, Red Hat, Linux Foundation, HashiCorp, PMI, NFPA, ASHRAE, IFMA, Uptime Institute).
- "udemy": un curso de udemy.com.
- "coursera": un curso, certificado profesional o especialización de coursera.org.
Solo incluye URLs que viste en los resultados de búsqueda y que lleven al curso, no a una búsqueda.

Devuelve SOLO este JSON:
{"habilidades": [{"habilidad": "", "certificacion_sugerida": "",
  "cursos": [{"tipo": "fabricante|udemy|coursera|otro", "nombre": "", "plataforma": "", "url": "", "gratis": true}]}]}`;
}
