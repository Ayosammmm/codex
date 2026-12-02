const fsp = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { collectUniverse, listFiles, resolveUpload } = require('./universeTransfer');

/*
 * Optimisation des images d'un univers dans /uploads (page /devtools) : toutes les images référencées par l'univers
 * (fiches, albums, messages, univers lui-même : voir universeTransfer.listFiles) sont réencodées dans leur format,
 * avec les mêmes nom et extension : aucun lien à mettre à jour.
 * - JPEG : orientation EXIF appliquée, qualité 82 (mozjpeg) ;
 * - PNG : compression sans perte maximale ;
 * - WebP (animés compris) : qualité 82 ;
 * - GIF : palette et images successives optimisées (légère perte tolérée entre images).
 * Les images plus grandes que MAX_SIDE (côté le plus long) sont réduites. Un fichier n'est remplacé que si la nouvelle
 * version fait gagner au moins MIN_GAIN. Les vignettes (cache/thumbs) se régénèrent seules : l'original est plus récent.
 * L'opération est longue : elle tourne en tâche de fond, suivie par `getJob` (voir controllers/devtoolsController.js).
 */

const MAX_SIDE = 2560;
const MIN_GAIN = 0.05;
const LIMIT_PIXELS = 100_000_000;
const FORMATS = {
  '.jpg': (img) => img.rotate().jpeg({ quality: 82, mozjpeg: true }),
  '.jpeg': (img) => img.rotate().jpeg({ quality: 82, mozjpeg: true }),
  '.png': (img) => img.png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }),
  '.webp': (img) => img.webp({ quality: 82, effort: 5 }),
  '.gif': (img) => img.gif({ effort: 10, interFrameMaxError: 8, interPaletteMaxError: 3 }),
};
const ANIMATED = new Set(['.webp', '.gif']);

/** Version optimisée d'un fichier, ou null si elle ne fait pas assez gagner. */
async function optimizeFile(abs, size) {
  const ext = path.extname(abs).toLowerCase();
  let image = sharp(abs, { animated: ANIMATED.has(ext), limitInputPixels: LIMIT_PIXELS });
  const { width, pageHeight, height } = await image.metadata();
  const frameHeight = pageHeight || height;
  if (Math.max(width || 0, frameHeight || 0) > MAX_SIDE) {
    image = image.resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
  }
  const buffer = await FORMATS[ext](image).toBuffer();
  return buffer.length <= size * (1 - MIN_GAIN) ? buffer : null;
}

// Tâches en cours / terminées (mémoire du serveur : perdues au redémarrage)
const jobs = new Map();
let nextJob = 1;

/**
 * Lance l'optimisation des images de l'univers en tâche de fond. Renvoie l'id de la tâche.
 * Tâche : { id, universeId, status: 'running' | 'done' | 'error', total, processed, optimized, before, after, errors: [{ file, error }], error? }
 * (`before` / `after` : poids total des fichiers remplacés, avant / après).
 */
async function startOptimization(universeId) {
  const data = await collectUniverse(universeId);
  if (!data) throw Object.assign(new Error('Univers introuvable'), { status: 404 });
  const files = listFiles(data).filter((p) => FORMATS[path.extname(p).toLowerCase()]);
  const job = { id: nextJob++, universeId, status: 'running', total: files.length, processed: 0, optimized: 0, before: 0, after: 0, errors: [] };
  jobs.set(job.id, job);

  (async () => {
    for (const file of files) {
      const abs = resolveUpload(file);
      try {
        const stat = abs && (await fsp.stat(abs).catch(() => null));
        if (stat) {
          const buffer = await optimizeFile(abs, stat.size);
          if (buffer) {
            const tmp = `${abs}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, buffer);
            await fsp.rename(tmp, abs);
            job.optimized += 1;
            job.before += stat.size;
            job.after += buffer.length;
          }
        }
      } catch (err) {
        job.errors.push({ file, error: err.message });
      }
      job.processed += 1;
    }
    job.status = 'done';
  })().catch((err) => {
    job.status = 'error';
    job.error = err.message;
  });
  return job.id;
}

const getJob = (id) => jobs.get(Number(id)) || null;

module.exports = { startOptimization, getJob };
