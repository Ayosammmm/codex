const { startOptimization, getJob } = require('../services/imageOptimizer');
const { httpError, toId, handle } = require('../services/messages');

/*
 * Outils de test (page /devtools, super admins seulement : middlewares/authorize.js).
 */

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
