// Lectura del CV (PDF, Word, texto) y generación del CV adaptado (Word y vista para imprimir/PDF).

export async function leerArchivoCV(archivo) {
  const nombre = archivo.name.toLowerCase();
  const buf = await archivo.arrayBuffer();
  if (nombre.endsWith(".pdf")) {
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
    const doc = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise;
    const paginas = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pag = await doc.getPage(i);
      const c = await pag.getTextContent();
      // Reconstruye líneas usando la posición vertical de cada fragmento
      let lineas = [], actual = "", yPrev = null;
      for (const it of c.items) {
        const y = Math.round(it.transform[5]);
        if (yPrev !== null && Math.abs(y - yPrev) > 2) { lineas.push(actual); actual = ""; }
        actual += (actual && !actual.endsWith(" ") && !it.str.startsWith(" ") ? " " : "") + it.str;
        yPrev = y;
        if (it.hasEOL) { lineas.push(actual); actual = ""; yPrev = null; }
      }
      if (actual) lineas.push(actual);
      paginas.push(lineas.map(l => l.trim()).filter(Boolean).join("\n"));
    }
    return paginas.join("\n\n");
  }
  if (nombre.endsWith(".docx")) {
    const r = await window.mammoth.extractRawText({ arrayBuffer: buf });
    return r.value.replace(/\n{3,}/g, "\n\n").trim();
  }
  if (nombre.endsWith(".txt") || nombre.endsWith(".md")) {
    return new TextDecoder().decode(buf);
  }
  if (nombre.endsWith(".doc")) throw new Error("El formato .doc antiguo no se puede leer. Guárdalo como .docx o PDF desde Word.");
  throw new Error("Formato no soportado. Usa PDF, Word (.docx) o texto.");
}

const ROTULOS = {
  es: { perfil: "Perfil profesional", competencias: "Competencias clave", experiencia: "Experiencia profesional",
        habilidades: "Habilidades", certificaciones: "Certificaciones", educacion: "Educación", idiomas: "Idiomas" },
  en: { perfil: "Professional Summary", competencias: "Core Competencies", experiencia: "Professional Experience",
        habilidades: "Skills", certificaciones: "Certifications", educacion: "Education", idiomas: "Languages" },
  pt: { perfil: "Resumo profissional", competencias: "Competências-chave", experiencia: "Experiência profissional",
        habilidades: "Habilidades", certificaciones: "Certificações", educacion: "Formação acadêmica", idiomas: "Idiomas" },
};

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const lista = x => (Array.isArray(x) ? x : x ? [x] : []).filter(v => v && String(v).trim());

export function cvHTML(cv, idioma = "es") {
  const R = ROTULOS[idioma] || ROTULOS.es;
  const sec = (t, cuerpo) => cuerpo ? `<section><h2>${t}</h2>${cuerpo}</section>` : "";
  const exp = lista(cv.experiencia).map(e => `
    <div class="cv-rol">
      <div class="cv-rol-cab"><span><strong>${esc(e.puesto)}</strong>${e.empresa ? " | " + esc(e.empresa) : ""}</span>
        <span class="cv-fechas">${esc([e.ubicacion, e.fechas].filter(Boolean).join(" · "))}</span></div>
      <ul>${lista(e.bullets).map(b => `<li>${esc(b)}</li>`).join("")}</ul>
    </div>`).join("");
  const hab = lista(cv.habilidades).map(h => `<p><strong>${esc(h.categoria)}:</strong> ${esc(h.items)}</p>`).join("");
  const li = arr => lista(arr).length ? `<ul>${lista(arr).map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  return `<article class="cv-hoja">
    <header><h1>${esc(cv.nombre)}</h1>
      ${cv.titular ? `<p class="cv-titular">${esc(cv.titular)}</p>` : ""}
      ${cv.contacto ? `<p class="cv-contacto">${esc(cv.contacto)}</p>` : ""}</header>
    ${sec(R.perfil, cv.perfil ? `<p>${esc(cv.perfil)}</p>` : "")}
    ${sec(R.competencias, lista(cv.competencias).length ? `<p class="cv-chips">${lista(cv.competencias).map(esc).join(" · ")}</p>` : "")}
    ${sec(R.experiencia, exp)}
    ${sec(R.habilidades, hab)}
    ${sec(R.certificaciones, li(cv.certificaciones))}
    ${sec(R.educacion, li(cv.educacion))}
    ${sec(R.idiomas, lista(cv.idiomas).length ? `<p>${lista(cv.idiomas).map(esc).join(" · ")}</p>` : "")}
  </article>`;
}

export async function cvDocx(cv, idioma = "es") {
  const D = window.docx;
  const R = ROTULOS[idioma] || ROTULOS.es;
  const AZUL = "1F4E79";
  const FUENTE = "Calibri";
  const t = (text, o = {}) => new D.TextRun({ text: String(text ?? ""), font: FUENTE, size: o.size || 21, bold: o.bold, color: o.color, italics: o.italics });
  const parrafo = (runs, o = {}) => new D.Paragraph({ children: Array.isArray(runs) ? runs : [runs], spacing: { after: o.after ?? 80, before: o.before ?? 0 }, alignment: o.align, ...o.extra });
  const titulo = txt => new D.Paragraph({
    children: [t(txt.toUpperCase(), { bold: true, color: AZUL, size: 22 })],
    spacing: { before: 220, after: 80 },
    border: { bottom: { color: AZUL, space: 2, style: D.BorderStyle.SINGLE, size: 6 } },
  });
  const viñeta = txt => new D.Paragraph({ children: [t(txt)], bullet: { level: 0 }, spacing: { after: 40 } });

  const hijos = [];
  hijos.push(parrafo(t(cv.nombre || "", { bold: true, size: 36, color: AZUL }), { after: 40, align: D.AlignmentType.CENTER }));
  if (cv.titular) hijos.push(parrafo(t(cv.titular, { size: 23, bold: true }), { after: 40, align: D.AlignmentType.CENTER }));
  if (cv.contacto) hijos.push(parrafo(t(cv.contacto, { size: 19, color: "444444" }), { after: 120, align: D.AlignmentType.CENTER }));
  if (cv.perfil) { hijos.push(titulo(R.perfil)); hijos.push(parrafo(t(cv.perfil))); }
  if (lista(cv.competencias).length) { hijos.push(titulo(R.competencias)); hijos.push(parrafo(t(lista(cv.competencias).join(" · ")))); }
  if (lista(cv.experiencia).length) {
    hijos.push(titulo(R.experiencia));
    for (const e of lista(cv.experiencia)) {
      hijos.push(new D.Paragraph({
        children: [t(e.puesto, { bold: true }), t(e.empresa ? "  |  " + e.empresa : "", { bold: true, color: AZUL })],
        spacing: { before: 120, after: 0 }, keepNext: true,
      }));
      const meta = [e.ubicacion, e.fechas].filter(Boolean).join("  ·  ");
      if (meta) hijos.push(parrafo(t(meta, { italics: true, size: 19, color: "555555" }), { after: 40, extra: { keepNext: true } }));
      for (const b of lista(e.bullets)) hijos.push(viñeta(b));
    }
  }
  if (lista(cv.habilidades).length) {
    hijos.push(titulo(R.habilidades));
    for (const h of lista(cv.habilidades)) hijos.push(parrafo([t((h.categoria || "") + ": ", { bold: true }), t(h.items)], { after: 40 }));
  }
  for (const [clave, rot] of [["certificaciones", R.certificaciones], ["educacion", R.educacion]]) {
    if (lista(cv[clave]).length) { hijos.push(titulo(rot)); for (const x of lista(cv[clave])) hijos.push(viñeta(x)); }
  }
  if (lista(cv.idiomas).length) { hijos.push(titulo(R.idiomas)); hijos.push(parrafo(t(lista(cv.idiomas).join(" · ")))); }

  const doc = new D.Document({
    creator: cv.nombre || "CV Match", title: "CV " + (cv.nombre || ""),
    sections: [{ properties: { page: { margin: { top: 850, bottom: 850, left: 950, right: 950 } } }, children: hijos }],
  });
  return D.Packer.toBlob(doc);
}

export async function cartaDocx(texto, nombre) {
  const D = window.docx;
  const parrafos = texto.split(/\n\s*\n|\n/).map(l => new D.Paragraph({
    children: [new D.TextRun({ text: l.trim(), font: "Calibri", size: 22 })], spacing: { after: 160 },
  }));
  const doc = new D.Document({ creator: nombre || "CV Match", sections: [{ properties: { page: { margin: { top: 1200, bottom: 1200, left: 1200, right: 1200 } } }, children: parrafos }] });
  return D.Packer.toBlob(doc);
}

export function descargar(blob, nombreArchivo) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function nombreSeguro(s) {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "CV";
}

export function imprimirCV(cv, idioma) {
  const v = window.open("", "_blank");
  if (!v) { alert("El navegador bloqueó la ventana. Permite ventanas emergentes para este sitio."); return; }
  v.document.write(`<!DOCTYPE html><html lang="${idioma}"><head><meta charset="utf-8"><title>CV ${esc(cv.nombre)}</title>
  <link rel="stylesheet" href="${new URL("css/cv.css", location.href)}"></head><body>${cvHTML(cv, idioma)}</body></html>`);
  v.document.close();
  setTimeout(() => { v.focus(); v.print(); }, 700);
}
