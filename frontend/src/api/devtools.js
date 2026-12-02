import { request } from './client';

/** Outils de test (page /devtools, super admins) : voir backend/controllers/devtoolsController.js. */
export const devtoolsApi = {
  /** Messages des fils mal placés par d'anciens imports : aperçu, ou appliqué avec `apply`. */
  reorderThreads: (universeId, apply = false) => request('/devtools/reorder-threads', { method: 'POST', body: { universeId, apply } }),
  /** Lance l'optimisation des images d'un univers : { jobId }. */
  optimizeImages: (universeId) => request('/devtools/optimize-images', { method: 'POST', body: { universeId } }),
  job: (id) => request(`/devtools/jobs/${id}`),
};
