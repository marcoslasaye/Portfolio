/**
 * Optimiza las imagenes de img/ a WebP redimensionado.
 *
 * Uso: npm run optimize:images
 *
 * - Detecta que imagenes usa realmente el HTML (webs.html, sosmed.html, contact.html).
 * - Redimensiona segun el rol: las cards del grid renderizan ~400px de CSS,
 *   asi que 800px cubre pantallas retina sin desperdiciar bytes.
 * - Nunca sobreescribe los originales: todo sale a img/optimized/.
 * - Idempotente: si el HTML ya apunta a img/optimized/, resuelve el origen igual.
 */

import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT, 'img');
const OUT_DIR = path.join(SRC_DIR, 'optimized');
const HTML_FILES = ['webs.html', 'sosmed.html', 'contact.html'];

/** Ancho maximo por defecto (cards del grid). */
const CARD_MAX_WIDTH = 800;

/**
 * Las cards renderizan h-48 (192px) de alto con object-cover, en columnas de
 * ~400px. O sea que la ventana visible es ~2:1 y el navegador RECORTA el resto:
 * una imagen 800x1422 llega entera y se muestra solo una banda central.
 * Recortando aca el mismo encuadre (cover + centro) el resultado visual es
 * identico y se dejan de enviar los pixeles que el navegador descartaba.
 */
const CARD_ASPECT_RATIO = 2;

/**
 * Overrides por archivo cuando el rol visual es distinto al de una card.
 * La clave es el nombre SIN extension: el HTML referencia .webp mientras el
 * original puede ser .jpg o .png, asi que comparar con extension falla.
 */
const WIDTH_OVERRIDES = {
  marcoslasaye_profile: 192, // avatar circular w-24 h-24 (96px CSS)
  point_down: 160, // flecha decorativa (object-contain, no se recorta)
  'point-down': 160,
};

/**
 * Punto focal del recorte 2:1, por nombre sin extension.
 *
 * El centro no siempre es el encuadre correcto: en capturas de pantalla y
 * posters verticales lo importante suele estar arriba (header, logo, titulo)
 * y el recorte al centro lo corta. OJO: si se cambia aca hay que cambiar
 * tambien la clase object-* del <img> en el HTML, porque el recorte real ya
 * viene hecho en el archivo y el CSS solo elige que banda mostrar.
 */
const CROP_POSITION = {
  marcoslasayeIG: 'top', // captura de perfil de Instagram
  PeekoSafari_YoutubeChannel: 'top', // captura de canal de YouTube
  Archipielago_Web: 'top', // captura de sitio web
  // TemplateGuestoftheDay2 se queda en el centro: con 'top' solo entraba el
  // titulo del poster y quedaban afuera las personas, que es lo que se quiere
  // mostrar. Si hace falta bajar mas, usar 'bottom' o un porcentaje custom.
};

/** Calidad WebP. 80 es el punto donde el ojo deja de notar el cambio. */
const QUALITY = 80;

/** Archivos que no son imagenes optimizables. */
const IGNORED = /\.(ico|pdf|svg)$/i;

/** El preview social se genera aparte, no se convierte. */
const GENERATED = /^preview\.(jpe?g|webp)$/i;

async function collectReferences() {
  const refs = new Set();
  for (const file of HTML_FILES) {
    const html = await readFile(path.join(ROOT, file), 'utf8');
    for (const match of html.matchAll(/["']\.?\/?img\/([^"']+\.(?:png|jpe?g|webp))["']/gi)) {
      refs.add(path.posix.normalize(match[1]).replace(/^optimized\//, ''));
    }
  }
  return refs;
}

async function sizeOf(file) {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/**
 * El HTML apunta a img/optimized/foo.webp, pero el original suele ser
 * foo.jpg o foo.png. Se prueba la referencia tal cual y despues el mismo
 * nombre base con las otras extensiones soportadas.
 */
async function resolveSource(name) {
  const base = path.join(SRC_DIR, path.parse(name).name);
  const candidates = [
    path.join(SRC_DIR, name),
    `${base}.jpg`,
    `${base}.jpeg`,
    `${base}.png`,
    `${base}.webp`,
  ];
  for (const candidate of candidates) {
    if ((await sizeOf(candidate)) > 0) return candidate;
  }
  return null;
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(0)} KB`;
}

async function main() {
  const refs = await collectReferences();
  if (refs.size === 0) {
    throw new Error('No se encontro ninguna referencia a img/ en el HTML.');
  }

  await mkdir(OUT_DIR, { recursive: true });

  // Cargar manifest existente para no perder entradas de procesamientos previos.
  let existingManifest = [];
  try {
    const existingContent = await readFile(path.join(OUT_DIR, 'manifest.json'), 'utf8');
    existingManifest = JSON.parse(existingContent).items || [];
  } catch {
    // Si no hay manifest previo, seguimos con uno vacío.
  }

  // Construir un mapa por output path para merge fácil.
  // El manifest existente ya usa output paths absolutizados (img/optimized/foo.webp).
  const existingByOutput = new Map();
  for (const item of existingManifest) {
    existingByOutput.set(item.output, item);
  }

  const newManifest = [];
  let totalIn = 0;
  let totalOut = 0;
  let failedCount = 0;

  for (const name of [...refs].sort()) {
    if (IGNORED.test(name) || GENERATED.test(name)) continue;

    try {
      const sourcePath = await resolveSource(name);
      if (!sourcePath) {
        console.warn(`AVISO: no se encontro el original de ${name} (se omite)`);
        continue;
      }

      const overrideKey = path.parse(name).name;
      const maxWidth = WIDTH_OVERRIDES[overrideKey] ?? CARD_MAX_WIDTH;
      const outputName = `${path.parse(name).name}.webp`;

      const image = sharp(sourcePath, { failOn: 'none' });
      const meta = await image.metadata();

      // Las cards se recortan al encuadre 2:1 que ya aplica object-cover.
      // Las que tienen override propio conservan su relacion de aspecto.
      const isCard = !(overrideKey in WIDTH_OVERRIDES);
      const targetWidth = Math.min(maxWidth, meta.width ?? maxWidth);
      const resizeOptions = isCard
        ? {
            width: targetWidth,
            height: Math.round(targetWidth / CARD_ASPECT_RATIO),
            fit: 'cover',
            position: CROP_POSITION[overrideKey] ?? 'centre',
          }
        : { width: maxWidth, withoutEnlargement: true };

      const { data, info } = await image
        .resize(resizeOptions)
        .webp({ quality: QUALITY, effort: 5 })
        .toBuffer({ resolveWithObject: true });

      await writeFile(path.join(OUT_DIR, outputName), data);

      const bytesIn = await sizeOf(sourcePath);
      totalIn += bytesIn;
      totalOut += info.size;

      newManifest.push({
        source: `img/${name}`,
        output: `img/optimized/${outputName}`,
        width: info.width,
        height: info.height,
        originalWidth: meta.width ?? null,
        originalHeight: meta.height ?? null,
        bytesIn,
        bytesOut: info.size,
      });

      const saved = bytesIn > 0 ? `${(100 - (info.size / bytesIn) * 100).toFixed(0)}%` : 'n/a';
      console.log(
        `${name} -> ${outputName}  ${meta.width ?? '?'}x${meta.height ?? '?'} => ${info.width}x${info.height}  ${formatKb(bytesIn)} => ${formatKb(info.size)}  (-${saved})`
      );
    } catch (error) {
      console.error(`ERROR procesando ${name}:`, error);
      failedCount += 1;
      continue;
    }
  }

  if (newManifest.length === 0) {
    if (failedCount > 0) {
      console.error(`\nFallaron ${failedCount} imagen(es) y no se genero ninguna nueva.`);
      process.exitCode = 1;
      return;
    }
    console.log(
      '\nNo hay originales disponibles (los ya convertidos se limpian del repo).\nNada que hacer: se conserva el manifest y los .webp existentes.'
    );
    return;
  }

  // Merge: conservar entradas existentes que no fueron reprocesadas, e incluir las nuevas.
  const mergedByOutput = new Map(existingByOutput); // start con las antiguas
  for (const item of newManifest) {
    mergedByOutput.set(item.output, item); // actualiza o agrega
  }

  const mergedItems = Array.from(mergedByOutput.values());

  // Imagen de preview para og:image / twitter:image (1200x630, formato social).
  // Los originales pueden no estar en el repo (se limpian para ahorrar espacio),
  // asi que esto es best-effort: si no esta el fuente, se conserva el preview actual.
  const previewSource = path.join(SRC_DIR, 'AerialView_BlueCoralKarimunjawa_min.jpg');
  try {
    await sharp(previewSource, { failOn: 'none' })
      .resize({ width: 1200, height: 630, fit: 'cover' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(path.join(SRC_DIR, 'preview.jpg'));
    console.log('preview.jpg generado (1200x630) para og:image');
  } catch {
    console.log('preview.jpg: sin original disponible, se conserva el existente');
  }

  await writeFile(
    path.join(OUT_DIR, 'manifest.json'),
    `${JSON.stringify({ generatedAt: new Date().toISOString(), items: mergedItems }, null, 2)}\n`
  );

  console.log(
    `\nProcesadas ahora: ${newManifest.length}  ${formatKb(totalIn)} => ${formatKb(totalOut)}  (-${(100 - (totalOut / totalIn) * 100).toFixed(0)}%)`
  );
  console.log(`Manifest: ${mergedItems.length} entradas`);

  if (failedCount > 0) {
    console.error(`\nADVERTENCIA: fallaron ${failedCount} imagen(es).`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
