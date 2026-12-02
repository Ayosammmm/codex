const fs = require('fs');
const path = require('path');
const sequelize = require('../config/database');
const Character = require('../models/Character');
const Place = require('../models/Place');
const Episode = require('../models/Episode');
const Story = require('../models/Story');
const EpisodeCharacter = require('../models/EpisodeCharacter');
const { RpScene } = require('../models/Roleplay');
const { literal } = require('sequelize');
const { Message, MessageCharacter, isHrpContent } = require('../models/Message');
const { isAdmin, canEditEntity } = require('../services/auth');
const { broadcast } = require('../services/realtime');
const { httpError, toId, handle } = require('../services/messages');
const { MAX_IMAGE_SIZE } = require('../middlewares/upload');

/*
 * Import de messages Discord (bot discord-bot/, commandes /codex-roleplay et /codex-story).
 * Le bot produit un fichier JSON ; la page « Importer depuis Discord » le lit, fait choisir à qui correspond chaque
 * intervenant, puis envoie ici les messages déjà attribués :
 * POST /api/imports/discord
 * {
 *   universeId,
 *   target: { type: 'place', placeId, sceneTitle? }       → fil du lieu (et scène facultative)
 *         | { type: 'episode', storyId, episodeTitle },   → nouvel épisode, à la fin de l'histoire
 *   messages: [{ content, characterIds: [id] (id négatif : inconnu « ??? »), createdAt, attachments?: [{ url, name, contentType, size }] }]
 * }
 * Les messages gardent leur date Discord ; dans un fil, ils prennent leur place selon cette date parmi les messages déjà là. Pièces jointes : téléchargées depuis le CDN de Discord (liens valables
 * environ 24 h après l'export) ; une image et un son par message Codex, les suivantes forment des messages à part.
 * Droits : éditeurs (middlewares/authorize.js) ; fil d'un lieu : personnages liés au compte (comme le roleplay),
 * épisode : droits sur l'histoire.
 */

const MAX_MESSAGES = 5000;
const MAX_CONTENT = 20000;
const UNKNOWN_COUNT = 5;
const MAX_AUDIO_SIZE = 20 * 1024 * 1024;
const READING_KEY = literal('COALESCE(`RpMessage`.`sortKey`, `RpMessage`.`id`)');
const DISCORD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const UPLOADS_ROOT = path.join(__dirname, '..', 'uploads');

const cleanText = (value) => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim().slice(0, MAX_CONTENT) : '');
const cleanTitle = (value) => (typeof value === 'string' ? value.trim().slice(0, 255) : '');

/** Pièce jointe Discord téléchargée dans /uploads/<folder>/images|sounds ; null si impossible ou d'un autre type. */
async function downloadAttachment(attachment, folder) {
  let url;
  try {
    url = new URL(attachment?.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !DISCORD_HOSTS.has(url.hostname)) return null;
  const type = String(attachment.contentType || '');
  const kind = type.startsWith('image/') ? 'image' : type.startsWith('audio/') ? 'sound' : null;
  if (!kind) return null;
  const max = kind === 'image' ? MAX_IMAGE_SIZE : MAX_AUDIO_SIZE;
  if (Number(attachment.size) > max) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > max) return null;
    const sub = `${folder}/${kind === 'image' ? 'images' : 'sounds'}`;
    const dir = path.join(UPLOADS_ROOT, sub);
    await fs.promises.mkdir(dir, { recursive: true });
    const base = path.basename(String(attachment.name || 'fichier')).replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').slice(-120) || 'fichier';
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${base}`;
    await fs.promises.writeFile(path.join(dir, name), buffer);
    return { kind, path: `/uploads/${sub}/${name}` };
  } catch {
    return null;
  }
}

/**
 * Messages reçus → lignes à créer, dans l'ordre chronologique : { content, characterIds, createdAt, imagePath, soundPath }.
 * Une image et un son au plus par ligne : les pièces jointes en trop forment des lignes sans texte, au même nom.
 */
async function prepareRows(list, folder) {
  const sorted = list
    .map((m, i) => ({ m, i, at: new Date(m?.createdAt) }))
    .map((x) => ({ ...x, at: Number.isNaN(x.at.getTime()) ? new Date() : x.at }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const rows = [];
  let skipped = 0;
  for (const { m, at } of sorted) {
    const ids = Array.isArray(m.characterIds) ? m.characterIds.map(Number) : [];
    const characterIds = [...new Set(ids.map(toId).filter(Boolean))];
    // Inconnus (« ??? », « ??? 2 »…) : id négatif, enregistrés à part comme dans le roleplay (services/messages.js)
    const unknown = [...new Set(ids.filter((id) => Number.isInteger(id) && id < 0 && -id <= UNKNOWN_COUNT))]
      .map((id, i) => ({ slot: -id, position: characterIds.length + i }));
    const images = [];
    const sounds = [];
    for (const attachment of Array.isArray(m.attachments) ? m.attachments.slice(0, 10) : []) {
      const file = await downloadAttachment(attachment, folder);
      if (!file) skipped += 1;
      else (file.kind === 'image' ? images : sounds).push(file.path);
    }
    const content = cleanText(m.content);
    const count = Math.max(images.length, sounds.length, content ? 1 : 0);
    for (let k = 0; k < count; k += 1) {
      rows.push({ content: k === 0 ? content : '', characterIds, unknownSpeakers: unknown.length ? unknown : null, createdAt: at, imagePath: images[k] || null, soundPath: sounds[k] || null });
    }
  }
  return { rows, skipped };
}

/**
 * Clés d'ordre de lecture (`sortKey`, voir services/messages.js) des lignes importées dans le fil d'un lieu, pour qu'elles
 * prennent leur place selon leur date parmi les messages déjà là : chaque ligne va juste avant le premier message du fil
 * plus récent qu'elle ; les lignes d'un même intervalle s'y répartissent dans l'ordre. Plus récentes que tout le fil :
 * pas de clé (à la fin, dans l'ordre d'écriture). `rows` : triées par date.
 */
async function threadKeys(placeId, rows, transaction) {
  const thread = await Message.findAll({
    where: { placeId, offThread: false },
    attributes: ['id', 'sortKey', 'createdAt'],
    order: [[READING_KEY, 'ASC'], ['id', 'ASC']],
    raw: true,
    transaction,
  });
  const keyOf = (m) => m.sortKey ?? m.id;
  // Intervalle de chaque ligne : index du premier message du fil plus récent qu'elle (thread.length : à la fin)
  let gap = 0;
  const gaps = rows.map((r) => {
    while (gap < thread.length && new Date(thread[gap].createdAt) <= r.createdAt) gap += 1;
    return gap;
  });
  const keys = new Array(rows.length).fill(null);
  for (let i = 0; i < rows.length;) {
    let j = i;
    while (j < rows.length && gaps[j] === gaps[i]) j += 1;
    const g = gaps[i];
    if (g < thread.length) {
      const hi = keyOf(thread[g]);
      const lo = g > 0 ? keyOf(thread[g - 1]) : hi - 1;
      for (let k = i; k < j; k += 1) keys[k] = lo + ((hi - lo) * (k - i + 1)) / (j - i + 1);
    }
    i = j;
  }
  return keys;
}

/** Destination : vérifie les droits, renvoie { folder, create(transaction, rows) → { values, sortKeys?, result }, done }. */
async function resolveTarget(user, universeId, target, characterIds) {
  if (target?.type === 'place') {
    const place = await Place.findByPk(toId(target.placeId), { attributes: ['id', 'universe_id'] });
    if (!place || place.universe_id !== universeId) throw httpError(404, 'Lieu introuvable dans cet univers.');
    if (!isAdmin(user)) {
      for (const id of characterIds) {
        if (!(await canEditEntity(user, 'character', id))) {
          throw httpError(403, 'Vous ne pouvez importer dans un fil qu’au nom des personnages qui vous sont liés.');
        }
      }
    }
    const sceneTitle = cleanTitle(target.sceneTitle);
    return {
      folder: 'roleplay',
      async create(transaction, rows) {
        const scene = sceneTitle
          ? await RpScene.create({ placeId: place.id, universe_id: universeId, title: sceneTitle, createdBy: user.id }, { transaction })
          : null;
        return {
          values: { placeId: place.id, sceneId: scene?.id ?? null, offThread: false },
          // Messages plus anciens que la fin du fil : à leur place, selon leur date
          sortKeys: await threadKeys(place.id, rows, transaction),
          result: { placeId: place.id, sceneId: scene?.id ?? null },
        };
      },
      done: () => broadcast(place.id, { type: 'scenes:changed' }),
    };
  }
  if (target?.type === 'episode') {
    const story = await Story.findByPk(toId(target.storyId), { include: [{ model: Episode, as: 'episodes', attributes: ['order'] }] });
    if (!story || story.universe_id !== universeId) throw httpError(404, 'Histoire introuvable dans cet univers.');
    if (!(await canEditEntity(user, 'story', story.id))) throw httpError(403, 'Vous ne pouvez pas modifier cette histoire.');
    const title = cleanTitle(target.episodeTitle);
    if (!title) throw httpError(400, 'Le titre de l’épisode est requis.');
    return {
      folder: 'episodes/messages',
      async create(transaction) {
        const order = Math.max(0, ...story.episodes.map((e) => e.order || 0)) + 1;
        const episode = await Episode.create({ title, order, universe_id: universeId }, { transaction });
        await story.addEpisode(episode, { transaction });
        if (characterIds.length) {
          await EpisodeCharacter.bulkCreate(characterIds.map((id) => ({ episode_id: episode.id, character_id: id, role: 'principal' })), { transaction });
        }
        return { values: { episodeId: episode.id, offThread: true }, result: { storyId: story.id, episodeId: episode.id } };
      },
      done: () => {},
    };
  }
  throw httpError(400, 'Destination de l’import invalide.');
}

exports.discord = handle('import Discord', async (req, res) => {
  const body = req.body || {};
  const universeId = toId(body.universeId);
  if (!universeId) throw httpError(400, 'universeId requis');
  const list = Array.isArray(body.messages) ? body.messages : [];
  if (!list.length) throw httpError(400, 'Aucun message à importer.');
  if (list.length > MAX_MESSAGES) throw httpError(400, `${MAX_MESSAGES} messages maximum par import.`);

  const characterIds = [...new Set(list.flatMap((m) => (Array.isArray(m?.characterIds) ? m.characterIds : [])).map(toId).filter(Boolean))];
  if (characterIds.length) {
    const found = await Character.count({ where: { id: characterIds, universe_id: universeId } });
    if (found !== characterIds.length) throw httpError(400, 'Personnage inconnu dans cet univers.');
  }
  const target = await resolveTarget(req.user, universeId, body.target, characterIds);

  const { rows, skipped } = await prepareRows(list, target.folder);
  if (!rows.length) throw httpError(400, 'Aucun message à importer (messages vides).');

  const result = await sequelize.transaction(async (transaction) => {
    const { values, sortKeys, result: out } = await target.create(transaction, rows);
    const created = await Message.bulkCreate(
      rows.map((r, i) => ({
        ...values,
        sortKey: sortKeys?.[i] ?? null,
        content: r.content,
        imagePath: r.imagePath,
        soundPath: r.soundPath,
        unknownSpeakers: r.unknownSpeakers,
        isHrp: !r.imagePath && !r.soundPath && isHrpContent(r.content),
        userId: req.user.id,
        universe_id: universeId,
        createdAt: r.createdAt,
        updatedAt: r.createdAt,
      })),
      { transaction },
    );
    const links = created.flatMap((message, i) => rows[i].characterIds.map((characterId, position) => ({ messageId: message.id, characterId, position })));
    if (links.length) await MessageCharacter.bulkCreate(links, { transaction });
    return out;
  });
  target.done();
  res.status(201).json({ ...result, imported: rows.length, skippedAttachments: skipped });
});
