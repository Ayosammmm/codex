import { request } from './client';

/**
 * Imports de messages venus d'ailleurs (voir backend/controllers/importsController.js).
 * discord({ universeId, target, messages }) → { placeId?, sceneId?, storyId?, episodeId?, imported, skippedAttachments }
 */
export const importsApi = {
  discord: (data) => request('/imports/discord', { method: 'POST', body: data }),
};
