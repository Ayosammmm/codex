import { useStoryReading } from '@/api/roleplay';
import { universePath } from '@/utils/universe';

/**
 * Entrées de lecture d'une histoire (undefined tant qu'elles chargent). Sans le module Roleplay : seulement les
 * épisodes à récit écrit.
 */
export function useStoryReadingEntries(storyId, { roleplay }) {
  const { data } = useStoryReading(storyId);
  if (!data) return undefined;
  return roleplay ? data.entries : data.entries.filter((e) => e.kind === 'episode');
}

/*
 * Lecture d'une histoire en visual novel : ses scènes de roleplay et ses épisodes à récit écrit, dans l'ordre
 * (api/roleplay.js, useStoryReading). Une scène s'ouvre avec ?histoire=<id> pour enchaîner sur la suite de l'histoire.
 */

/** Lien de lecture en visual novel d'une entrée { kind: 'scene' | 'episode', id }, dans l'histoire `storyId`. */
export function readingHref(universe, storyId, { kind, id }, { vn = true } = {}) {
  const view = vn ? 'vue=vn' : '';
  if (kind === 'episode') return `${universePath(universe, `histoires/${storyId}/episodes/${id}`)}${view ? `?${view}` : ''}`;
  return `${universePath(universe, `roleplay/scenes/${id}`)}?histoire=${storyId}${view ? `&${view}` : ''}`;
}

/** Entrée de l'ordre de lecture (api) → { kind, id, title }. */
export const readingTarget = (entry) => entry && { kind: entry.kind, id: entry.kind === 'scene' ? entry.sceneId : entry.episodeId, title: entry.title };

// Libellés du visual novel lu dans une histoire : la suite peut être une scène ou un épisode
export const STORY_READING_LABELS = { previous: 'Précédent', next: 'Suite de l’histoire' };
