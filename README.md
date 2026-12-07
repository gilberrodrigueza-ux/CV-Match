# CV Match (versión web)

Busca empleos remotos e internacionales que encajan con tu perfil y adapta tu CV a cada oferta con IA, sin inventar datos.

- **Sin servidor y sin cuentas.** Es una página estática: cada visitante crea uno o varios perfiles, que quedan guardados solo en su navegador.
- **Cada usuario usa su propia clave de IA:** Claude (Anthropic), Gemini (Google) o las dos combinadas. El dueño del sitio no paga nada por el uso de la IA.
- **Fuentes de ofertas:**
  - búsqueda web con IA (LinkedIn, Indeed, portales de empresas y bolsas locales);
  - bolsas con API pública: Get on Board (tech LATAM), Remotive, Remote OK, Jobicy y Arbeitnow. Himalayas y Working Nomads no permiten que una página web lea sus datos, así que llegan solo por la búsqueda con IA;
  - portales de empleo de las empresas que sigue cada usuario (Greenhouse, Lever, Ashby, SmartRecruiters y Workable), revisados directo y gratis.
- **Mejorar mi perfil:** diagnóstico del CV como lo vería un reclutador (puntos fuertes, puntos negativos y cómo corregirlos), brechas frente a las ofertas encontradas, Top 5 de habilidades para aprender con cursos, plan de estudio y recálculo del match.
- **Por cada oferta:** puntaje de match, preguntas sobre lo que el CV no dice, CV adaptado en Word o PDF y carta de presentación.

## Publicarlo en GitHub Pages (gratis)

1. Crea una cuenta en [github.com](https://github.com) si no tienes.
2. Crea un repositorio nuevo, por ejemplo `cvmatch`. Puede ser público.
3. Sube todo el contenido de esta carpeta a la raíz del repositorio. Por ejemplo con
   **Add file → Upload files**, arrastrando las carpetas `css`, `img`, `js` y `vendor`, y los archivos `index.html`, `.nojekyll` y `README.md`.
4. En el repositorio entra a **Settings → Pages**:
   - en **Source**, elige **Deploy from a branch**;
   - en **Branch**, elige `main` y la carpeta `/ (root)`;
   - pulsa **Save**.
5. En uno o dos minutos el sitio queda en `https://TU-USUARIO.github.io/cvmatch/`.

## Usar tu propio dominio

1. Compra el dominio en cualquier registrador: Namecheap, Cloudflare, GoDaddy, Porkbun, etc.
2. En el panel DNS del registrador crea estos registros.

   Si vas a usar un **subdominio**, como `www.tudominio.com` o `cv.tudominio.com`:
   - un registro `CNAME` con nombre `www` (o `cv`) que apunte a `TU-USUARIO.github.io`.

   Si vas a usar el **dominio raíz** (`tudominio.com`):
   - cuatro registros `A` que apunten a `185.199.108.153`, `185.199.109.153`, `185.199.110.153` y `185.199.111.153`;
   - y un `CNAME` de `www` a `TU-USUARIO.github.io`.
3. En GitHub, en **Settings → Pages → Custom domain**, escribe tu dominio y pulsa **Save**. GitHub crea solo el archivo `CNAME`.
4. Cuando el DNS propague (de minutos a 24 horas), marca **Enforce HTTPS**.

Recomendación: verifica el dominio en tu cuenta de GitHub (**Settings → Pages → Add a domain**). Así nadie más puede apuntarlo a su propio sitio.

## Qué necesita cada usuario

Al menos una de estas dos claves:
- **Claude:** una API key de Anthropic, que se crea en [console.anthropic.com](https://console.anthropic.com/settings/keys), con saldo cargado en **Billing**. Para buscar ofertas con Claude, la búsqueda web debe estar habilitada en la consola.
- **Gemini:** una clave de Google, que se crea en [aistudio.google.com/apikey](https://aistudio.google.com/apikey). Tiene una capa gratis con límites diarios. En esa capa, Google puede usar los datos enviados para mejorar sus productos, y la app lo advierte.

Opcional, **sin pagar a Claude ni a Google:** en *Mi propio modelo* se configura cualquier servicio compatible con OpenAI: Ollama o LM Studio en la propia PC (gratis y privado), OpenRouter o Groq. Para Ollama hay que permitir el origen de la página (`setx OLLAMA_ORIGINS "https://…github.io"`) y reiniciarlo. Estos modelos no buscan en internet: para buscar ofertas se usa Tavily o las bolsas de empleo.

Opcional: una clave de **Tavily** ([app.tavily.com](https://app.tavily.com), 1000 búsquedas gratis al mes). Con ella, las ofertas se buscan en Tavily y la IA solo lee los resultados, que cuesta mucho menos que la búsqueda web de Claude o Gemini. Si Tavily falla o se acaba el cupo, la app usa sola la búsqueda de la IA.

Con las dos claves, en **Mi perfil → Dónde buscar → Modelos de IA** se puede elegir un modelo para buscar y clasificar ofertas y otro para analizar y escribir el CV. Por ejemplo: Gemini Flash para buscar y Claude Sonnet para el CV.
- Costo aproximado con Claude:
  - buscar ofertas: de 2 a 5 centavos de dólar por área con Claude Haiku;
  - analizar y adaptar un CV: de 10 a 20 centavos con Claude Sonnet.

## Ahorro de costos

- Cada área se busca en la web como máximo una vez cada 6 horas, salvo que el usuario marque buscar de nuevo.
- Las ofertas repetidas, detectadas por enlace o por empresa y puesto, y las de títulos excluidos se descartan antes de pasar por la IA.
- El CV va en caché de prompts al analizar y redactar. En Claude esa parte se cobra a una fracción del precio; en Gemini el caché es automático.

## Privacidad y seguridad

- Perfiles, CV, respuestas y claves se guardan en el navegador del usuario: en IndexedDB, o en `localStorage` si el navegador no la permite.
- El CV solo se envía a la IA elegida: `api.anthropic.com` o `generativelanguage.googleapis.com`. La página tiene una política de seguridad (CSP) que no le permite conectarse a otros sitios, salvo las tres bolsas de empleo.
- **Usuario y contraseña por perfil (recomendado):** el perfil completo, incluidas las claves de IA, se cifra en el navegador con AES-GCM de 256 bits y una llave derivada de la contraseña con PBKDF2-SHA256 (600 000 iteraciones). La contraseña no se guarda en ningún lado, así que si se olvida solo se recupera con un respaldo. Los respaldos de un perfil con contraseña también salen cifrados.
- En computadoras compartidas sin contraseña conviene desmarcar «Recordar las claves». Así se borran al cerrar el navegador.
- Para llevar un perfil a otra computadora, se usa **Mi perfil → Exportar respaldo** y luego **Importar respaldo** en la otra computadora.

## Probarlo en tu computadora

Necesita un servidor local, porque los módulos de JavaScript no funcionan abriendo el archivo con doble clic:

```
python -m http.server 8000
```

Luego abre `http://localhost:8000`.

## Publicar cambios

Antes de subir cambios, ejecuta `python herramientas/versionar.py`. Eso agrega una versión nueva a los enlaces de JS y CSS, para que los navegadores carguen los archivos nuevos y no copias viejas guardadas en caché.

## Estructura

```
index.html          página principal
css/app.css         estilos de la app
css/cv.css          estilos del CV (pantalla e impresión)
js/app.js           interfaz: perfiles, asistente, búsqueda, adaptación, historial
js/catalogo.js      campos profesionales y áreas de trabajo (aquí se agregan más)
js/prompts.js       instrucciones para la IA (regla de no inventar)
js/ia.js            llamadas a Claude y Gemini, y cálculo de costos
js/fuentes.js       bolsas de empleo remoto y filtro por ubicación
js/documentos.js    lectura de PDF/Word y generación del CV en Word
js/almacen.js       perfiles en el navegador, respaldo e importación
js/cifrado.js       cifrado de perfiles con contraseña (Web Crypto)
js/tavily.js        búsqueda con Tavily
vendor/             pdf.js (Apache-2.0), mammoth (BSD-2), docx (MIT)
```

Para agregar campos o áreas, edita `js/catalogo.js`. Cada área tiene:
- un nombre;
- una consulta de búsqueda;
- palabras del título que se usan para filtrar las ofertas;
- `remoto`, que indica si esa área suele tener puestos 100 % remotos.
