const { misplacedThreadMessages, applyThreadOrder } = require('../services/chronology');
const { startOptimization, getJob } = require('../services/imageOptimizer');
const { httpError, toId, handle } = require('../services/messages');

/*
 * Outils de test (page /devtools, super admins seulement : middlewares/authorize.js).
 */

/**
 * POST /api/devtools/reorder-threads { universeId, apply? } : messages des fils mal placés par d'anciens imports
 * (services/chronology.js). Sans `apply` : aperçu. Réponse : { total, moved, places: [{ placeId, count, from, to, samples }], applied }.
 */
exports.reorderThreads = handle('devtools reorder', async (req, res) => {
  const universeId = toId(req.body?.universeId);
  if (!universeId) throw httpError(400, 'universeId requis');
  const { total, changes } = await misplacedThreadMessages(universeId);
  const apply = req.body?.apply === true;
  if (apply && changes.length) await applyThreadOrder(changes);
  const byPlace = new Map();
  for (const c of changes) byPlace.set(c.placeId, [...(byPlace.get(c.placeId) || []), c]);
  res.json({
    total,
    moved: changes.length,
    applied: apply,
    places: [...byPlace].map(([placeId, list]) => ({
      placeId,
      count: list.length,
      from: list[0].createdAt,
      to: list.at(-1).createdAt,
      samples: list.slice(0, 3).map((c) => ({ id: c.id, createdAt: c.createdAt, content: c.content.slice(0, 80) })),
    })),
  });
});

/** POST /api/devtools/optimize-images { universeId } → { jobId } ; suivi : GET /api/devtools/jobs/:id */
exports.optimizeImages = handle('devtools images', async (req, res) => {
  const universeId = toId(req.body?.universeId);
  if (!universeId) throw httpError(400, 'universeId requis');
  res.status(202).json({ jobId: await startOptimization(universeId) });
});

exports.job = handle('devtools job', async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) throw httpError(404, 'Tâche introuvable (le serveur a peut-être redémarré).');
  res.json(job);
});
