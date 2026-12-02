import { request } from './client';

/** Outils de test (page /devtools, super admins) : voir backend/controllers/devtoolsController.js. */
export const devtoolsApi = {
  /** Lance l'optimisation des images d'un univers : { jobId }. */
  optimizeImages: (universeId) => request('/devtools/optimize-images', { method: 'POST', body: { universeId } }),
  job: (id) => request(`/devtools/jobs/${id}`),
};
