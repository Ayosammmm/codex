import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from './client';

/*
 * Messages : système commun du roleplay (fils, scènes : api/roleplay.js) et des récits d'épisodes
 * (voir backend/services/messages.js). Un message : { id, content, characterIds, characterForms, author, roll, effect, imagePath,
 * soundPath, isHrp, placeId, sceneId, episodeId, travels, createdAt, updatedAt }.
 * `characterForms` : { [characterId]: formId } — forme des personnages qui ne sont pas dans leur forme par défaut.
 */

/**
 * Envoi de plusieurs messages d'un coup : { parts: [{ content, characterIds, formIds?, command? }], image?, sound?, after?, before? }
 * (`formIds` : { [characterId]: formId }, forme de chaque personnage ; absente : forme par défaut).
 * (`after` / `before` : id du message après / avant lequel les insérer, récit d'épisode).
 */
export const postMessages = (path, { parts, image, sound, after, before }) => {
  const position = { ...(after && { after }), ...(before && { before }) };
  if (!image && !sound) return request(path, { method: 'POST', body: { parts, ...position } });
  const form = new FormData();
  form.append('parts', JSON.stringify(parts));
  for (const [key, id] of Object.entries(position)) form.append(key, String(id));
  if (image) form.append('image', image);
  if (sound) form.append('sound', sound);
  return request(path, { method: 'POST', body: form });
};

export const messagesApi = {
  /**
   * Modifie un message : { content?, characterIds?, image?, removeImage?, sound?, removeSound? } (`image` / `sound` :
   * nouveaux fichiers, envoyés en multipart ; `removeImage` / `removeSound` : retire l'image / le son actuels).
   */
  update: (id, { image, sound, ...data }) => {
    if (!image && !sound) return request(`/messages/${id}`, { method: 'PUT', body: data });
    const form = new FormData();
    for (const [key, value] of Object.entries(data)) if (value !== undefined) form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
    if (image) form.append('image', image);
    if (sound) form.append('sound', sound);
    return request(`/messages/${id}`, { method: 'PUT', body: form });
  },
  remove: (id) => request(`/messages/${id}`, { method: 'DELETE' }),
  /** Récit d'un épisode : { messages, effectsBefore }. */
  episode: (episodeId) => request(`/episodes/${episodeId}/messages`),
  createEpisodeMessages: (episodeId, data) => postMessages(`/episodes/${episodeId}/messages`, data),
};

export const messageKeys = {
  episode: (episodeId) => ['messages', 'episode', Number(episodeId)],
};

/** Récit d'un épisode, en messages : { messages, effectsBefore }. */
export const useEpisodeMessages = (episodeId, { enabled = true } = {}) =>
  useQuery({ queryKey: messageKeys.episode(episodeId), queryFn: () => messagesApi.episode(episodeId), enabled: enabled && Number(episodeId) > 0 });

/** Écriture (à la fin, ou insérés avec `after` / `before`), modification et suppression des messages du récit d'un épisode. */
export const useEpisodeMessageMutations = (episodeId) => {
  const queryClient = useQueryClient();
  const key = messageKeys.episode(episodeId);
  // Ordre de lecture (`sortKey`) : un message inséré prend sa place entre les autres
  const setMessages = (fn) =>
    queryClient.setQueryData(key, (data) => data && { ...data, messages: fn(data.messages).sort((a, b) => a.sortKey - b.sortKey || a.id - b.id) });
  return {
    createMany: useMutation({
      mutationFn: (data) => messagesApi.createEpisodeMessages(episodeId, data),
      onSuccess: (created) => setMessages((list) => [...list, ...created.filter((m) => !list.some((x) => x.id === m.id))]),
    }),
    update: useMutation({
      mutationFn: ({ id, data }) => messagesApi.update(id, data),
      onSuccess: (message) => setMessages((list) => list.map((m) => (m.id === message.id ? message : m))),
    }),
    remove: useMutation({
      mutationFn: (id) => messagesApi.remove(id),
      onSuccess: (_data, id) => setMessages((list) => list.filter((m) => m.id !== id)),
    }),
  };
};
