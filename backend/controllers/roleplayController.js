const { Op, QueryTypes, fn, col, literal } = require('sequelize');
const sequelize = require('../config/database');
const Place = require('../models/Place');
const Episode = require('../models/Episode');
const Story = require('../models/Story');
const { RpScene, RpMessage, RpMessageCharacter, RpSceneEpisode, RpRead } = require('../models/Roleplay');
const { isAdmin } = require('../services/auth');
const { broadcast } = require('../services/realtime');
const messages = require('../services/messages');

const { httpError, toId, toIds, handle: handleAs } = messages;

// Sous-dossier d'uploads des pièces jointes envoyées dans les fils (/uploads/roleplay/images|sounds)
exports.uploadAttachments = messages.attachmentsMiddleware('roleplay');

/*
 * Roleplay écrit : fil de messages par lieu, scènes, liens scène ↔ épisode.
 * Les messages eux-mêmes (écriture, modification, suppression) sont un système commun : services/messages.js.
 * Ce contrôleur y ajoute ce qui est propre au roleplay : fils des lieux, déplacements des personnages, temps réel.
 * Lecture : tout compte connecté. Écriture (filtrée par middlewares/authorize.js) : éditeurs et admins, avec :
 * - écrire au nom d'un personnage : admins, ou éditeurs liés à ce personnage ;
 * - supprimer une scène : son créateur, ou un admin.
 * Marquer un fil comme lu : tout compte connecté.
 */

const PAGE_SIZE = 50;

/*
 * Ordre des messages : ordre de lecture, COALESCE(sortKey, id) (voir services/messages.js) : un message inséré avant / après
 * un autre prend une clé entre ses voisins. Les clés sont à l'échelle des ids : elles se comparent d'un fil à l'autre
 * (déplacements des personnages, lieu actuel).
 */
const KEY = 'COALESCE(m.sortKey, m.id)';
const READING_KEY = literal('COALESCE(`RpMessage`.`sortKey`, `RpMessage`.`id`)');
const keyOf = (m) => m.sortKey ?? m.id;

const handle = (label, fnc) => handleAs(`roleplay ${label}`, fnc);

// ---------------------------------------------------------------------------
// Déplacements des personnages (extension des messages)
// ---------------------------------------------------------------------------

/**
 * Personnages des messages, dans l'ordre, avec pour chacun son message précédent et suivant (tous lieux confondus,
 * hors messages hors des fils) :
 * [{ messageId, characterId, prevId, nextId }].
 */
async function speakerLinks(messageIds) {
  const [rows] = await sequelize.query(
    `SELECT mc.messageId, mc.characterId,
       (SELECT p.messageId FROM rp_message_characters p JOIN rp_messages pm ON pm.id = p.messageId AND pm.offThread = 0
         WHERE p.characterId = mc.characterId AND COALESCE(pm.sortKey, pm.id) < ${KEY}
         ORDER BY COALESCE(pm.sortKey, pm.id) DESC LIMIT 1) AS prevId,
       (SELECT n.messageId FROM rp_message_characters n JOIN rp_messages nm ON nm.id = n.messageId AND nm.offThread = 0
         WHERE n.characterId = mc.characterId AND COALESCE(nm.sortKey, nm.id) > ${KEY}
         ORDER BY COALESCE(nm.sortKey, nm.id) ASC LIMIT 1) AS nextId
       FROM rp_message_characters mc JOIN rp_messages m ON m.id = mc.messageId
      WHERE mc.messageId IN (:messageIds) ORDER BY mc.position ASC`,
    { replacements: { messageIds } },
  );
  return rows;
}

/**
 * Déplacements des personnages d'un message, d'après leur message précédent et suivant :
 * - arrivals : [{ characterId, fromPlaceId, fromMessageId }] (fromPlaceId null : toute première apparition) ;
 * - departures : [{ characterId, toPlaceId, toMessageId }] (le personnage parle ensuite dans un autre lieu).
 */
function travelsOf(message, links, placeOf) {
  const arrivals = [];
  const departures = [];
  for (const l of links) {
    const fromPlaceId = l.prevId ? placeOf.get(l.prevId) : null;
    if (!l.prevId) arrivals.push({ characterId: l.characterId, fromPlaceId: null, fromMessageId: null });
    else if (fromPlaceId && fromPlaceId !== message.placeId) arrivals.push({ characterId: l.characterId, fromPlaceId, fromMessageId: l.prevId });
    const toPlaceId = l.nextId ? placeOf.get(l.nextId) : null;
    if (toPlaceId && toPlaceId !== message.placeId) departures.push({ characterId: l.characterId, toPlaceId, toMessageId: l.nextId });
  }
  return { arrivals, departures };
}

/** Ajoute leurs déplacements aux messages des fils (les autres, scène hors roleplay ou récit d'épisode, n'en ont pas). */
async function addTravels(rows, json) {
  const inThreads = rows.filter((m) => m.placeId && !m.offThread);
  if (!inThreads.length) return;
  const links = await speakerLinks(inThreads.map((m) => m.id));
  const neighbourIds = [...new Set(links.flatMap((l) => [l.prevId, l.nextId]).filter(Boolean))];
  const neighbours = neighbourIds.length ? await RpMessage.findAll({ where: { id: neighbourIds }, attributes: ['id', 'placeId'], raw: true }) : [];
  const placeOf = new Map(neighbours.map((n) => [n.id, n.placeId]));
  rows.forEach((m, i) => {
    if (m.placeId && !m.offThread) json[i].travels = travelsOf(m, links.filter((l) => l.messageId === m.id), placeOf);
  });
}

/**
 * Messages voisins (précédent et suivant de chaque personnage, tous lieux) d'un message créé, modifié ou supprimé :
 * leurs arrivées / départs changent, ils sont renvoyés aux fils concernés. `skip` : messages déjà diffusés.
 */
async function refreshNeighbours(around, skip = []) {
  const ids = new Set();
  for (const { messageId, key, characterIds } of around) {
    for (const characterId of characterIds) {
      const neighbour = (op, order) =>
        sequelize.query(
          `SELECT mc.messageId FROM rp_message_characters mc JOIN rp_messages m ON m.id = mc.messageId AND m.offThread = 0
            WHERE mc.characterId = :characterId AND ${KEY} ${op} :key AND m.id <> :messageId ORDER BY ${KEY} ${order} LIMIT 1`,
          { replacements: { characterId, key, messageId }, type: QueryTypes.SELECT, plain: true },
        );
      const [prev, next] = await Promise.all([neighbour('<', 'DESC'), neighbour('>', 'ASC')]);
      for (const link of [prev, next]) if (link && !skip.includes(link.messageId)) ids.add(link.messageId);
    }
  }
  for (const id of ids) {
    const message = await messages.loadMessage(id);
    if (message?.placeId) broadcast(message.placeId, { type: 'message:updated', message });
  }
}

const logRefresh = (err) => console.error('Erreur roleplay refreshNeighbours:', err);

// Messages des fils modifiés / supprimés par les routes communes (/api/messages/:id) : temps réel et déplacements
messages.extendMessages({
  serialize: addTravels,
  updated: (message, { previousCharacterIds }) => {
    if (!message.placeId || message.offThread) return;
    broadcast(message.placeId, { type: 'message:updated', message });
    // Personnages changés : les déplacements de leurs messages voisins aussi
    const changed = [
      ...message.characterIds.filter((id) => id > 0 && !previousCharacterIds.includes(id)),
      ...previousCharacterIds.filter((id) => !message.characterIds.includes(id)),
    ];
    if (changed.length) refreshNeighbours([{ messageId: message.id, key: keyOf(message), characterIds: changed }], [message.id]).catch(logRefresh);
  },
  deleted: (row, { characterIds }) => {
    if (!row.placeId || row.offThread) return;
    broadcast(row.placeId, { type: 'message:deleted', messageId: row.id, sceneId: row.sceneId });
    // Le personnage passe désormais directement du message précédent au suivant
    refreshNeighbours([{ messageId: row.id, key: keyOf(row), characterIds }]).catch(logRefresh);
  },
});

// ---------------------------------------------------------------------------
// Scènes
// ---------------------------------------------------------------------------

/**
 * Scènes pour l'API : champs de la scène, avec le nombre de messages, leurs dates (premier / dernier),
 * les personnages qui y parlent et les épisodes liés.
 */
async function serializeScenes(scenes) {
  scenes = scenes.filter(Boolean);
  if (!scenes.length) return [];
  const ids = scenes.map((s) => s.id);
  const stats = await RpMessage.findAll({
    attributes: ['sceneId', [fn('COUNT', col('id')), 'count'], [fn('MIN', col('createdAt')), 'firstAt'], [fn('MAX', col('createdAt')), 'lastAt']],
    where: { sceneId: ids },
    group: ['sceneId'],
    raw: true,
  });
  const [speakerRows] = await sequelize.query(
    'SELECT DISTINCT m.sceneId, mc.characterId FROM rp_messages m JOIN rp_message_characters mc ON mc.messageId = m.id WHERE m.sceneId IN (:ids)',
    { replacements: { ids } },
  );
  const episodes = await RpSceneEpisode.findAll({ where: { sceneId: ids }, raw: true });
  return scenes.map((s) => {
    const stat = stats.find((r) => r.sceneId === s.id);
    return {
      id: s.id,
      placeId: s.placeId,
      standalone: s.standalone,
      title: s.title,
      description: s.description,
      createdBy: s.createdBy,
      createdAt: s.createdAt,
      messageCount: Number(stat?.count || 0),
      firstAt: stat?.firstAt || null,
      lastAt: stat?.lastAt || null,
      characterIds: speakerRows.filter((r) => r.sceneId === s.id).map((r) => r.characterId),
      episodeIds: episodes.filter((e) => e.sceneId === s.id).map((e) => e.episodeId),
    };
  });
}

// ---------------------------------------------------------------------------
// Messages des fils
// ---------------------------------------------------------------------------

const findPlace = async (placeId) => {
  const place = await Place.findByPk(toId(placeId), { attributes: ['id', 'universe_id'] });
  if (!place) throw httpError(404, 'Lieu non trouvé');
  return place;
};

/**
 * Fond et ambiance en vigueur juste avant un message (`message` : { id, sortKey }) : dernières commandes /fond… et
 * /ambiance… qui le précèdent (point de départ du fil chargé, quand ces commandes sont dans des pages pas encore chargées).
 */
async function effectsBefore(placeId, message) {
  if (!message) return { background: null, ambience: null };
  const last = (prefix) =>
    RpMessage.findOne({
      where: {
        placeId, offThread: false, effect: { [Op.like]: `${prefix}%` },
        [Op.and]: [sequelize.where(READING_KEY, { [Op.lt]: keyOf(message) })],
      },
      attributes: ['id', 'effect', 'imagePath', 'soundPath'],
      order: [[READING_KEY, 'DESC'], ['id', 'DESC']],
      raw: true,
    });
  const [background, ambience] = await Promise.all([last('background'), last('ambience')]);
  return { background, ambience };
}

/** Fil d'un lieu, du plus ancien au plus récent : ?before=<id> pour remonter. */
exports.listMessages = handle('listMessages', async (req, res) => {
  const place = await findPlace(req.params.placeId);
  const before = toId(req.query.before);
  const limit = Math.min(Number(req.query.limit) || PAGE_SIZE, 200);

  // Page précédant le message `before`, dans l'ordre de lecture (message disparu entre-temps : selon son id)
  const anchor = before ? await RpMessage.findByPk(before, { attributes: ['id', 'sortKey'] }) : null;
  const where = {
    placeId: place.id,
    offThread: false,
    ...(before && { [Op.and]: [sequelize.where(READING_KEY, { [Op.lt]: anchor ? keyOf(anchor) : before })] }),
  };
  const rows = await RpMessage.findAll({ where, include: [messages.authorInclude], order: [[READING_KEY, 'DESC'], ['id', 'DESC']], limit: limit + 1 });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  res.json({ messages: await messages.serializeMessages(page), hasMore, effectsBefore: await effectsBefore(place.id, page[0]) });
});

// Point d'insertion d'un envoi : `after` / `before` (id d'un message), sinon à la fin
const positionOf = (req) => ({ after: req.body?.after, before: req.body?.before });
const isInsertion = (req) => Boolean(toId(req.body?.after) || toId(req.body?.before));

/** Messages créés dans un fil : temps réel, et déplacements des messages voisins de leurs personnages. */
function threadCreated(created) {
  for (const message of created) broadcast(message.placeId, { type: 'message:created', message });
  // Message précédent / suivant de chaque personnage (souvent dans un autre lieu) : « est parti vers… », « est arrivé depuis… »
  // (personnages de l'univers seulement : les inconnus, id négatif, ne se déplacent pas)
  refreshNeighbours(
    created.map((m) => ({ messageId: m.id, key: keyOf(m), characterIds: m.characterIds.filter((id) => id > 0) })),
    created.map((m) => m.id),
  ).catch(logRefresh);
}

/**
 * Nouveaux messages dans le fil d'un lieu (format : services/messages.js, createMessages), à la fin du fil ou insérés
 * avant / après un de ses messages (`after` / `before`).
 */
exports.createMessages = handle('createMessages', async (req, res) => {
  const created = await messages.createMessages(req, async (count) => {
    const place = await findPlace(req.params.placeId);
    const sortKeys = await messages.insertionKeys({ placeId: place.id, offThread: false }, positionOf(req), count);
    return { universeId: place.universe_id, values: { placeId: place.id }, sortKeys };
  });
  res.status(201).json(created);
  threadCreated(created);
});

/**
 * Nouveaux messages écrits depuis l'édition d'une scène (même format, `after` / `before` possibles) :
 * - scène hors roleplay : écrits dans la scène, hors des fils ;
 * - scène du roleplay : insérés avant / après un de ses messages, dans le fil du lieu, et rattachés à la scène.
 */
exports.createSceneMessages = handle('createSceneMessages', async (req, res) => {
  let inThread = false;
  const created = await messages.createMessages(req, async (count) => {
    const scene = await RpScene.findByPk(toId(req.params.id));
    if (!scene) throw httpError(404, 'Scène non trouvée');
    if (scene.standalone) {
      const sortKeys = await messages.insertionKeys({ sceneId: scene.id, offThread: true }, positionOf(req), count);
      return { universeId: scene.universe_id, values: { placeId: scene.placeId, sceneId: scene.id, offThread: true }, sortKeys };
    }
    if (!isInsertion(req)) throw httpError(400, 'Les messages de cette scène s’écrivent dans le fil de son lieu, ou s’insèrent entre ses messages.');
    const anchorId = toId(req.body?.after) || toId(req.body?.before);
    if (!(await RpMessage.count({ where: { id: anchorId, sceneId: scene.id } }))) throw httpError(404, 'Message de référence introuvable dans cette scène.');
    inThread = true;
    const sortKeys = await messages.insertionKeys({ placeId: scene.placeId, offThread: false }, positionOf(req), count);
    return { universeId: scene.universe_id, values: { placeId: scene.placeId, sceneId: scene.id }, sortKeys };
  });
  res.status(201).json(created);
  if (inThread) threadCreated(created);
});

/** Marque le fil d'un lieu comme lu jusqu'à { messageId } (jamais en arrière). */
exports.markRead = handle('markRead', async (req, res) => {
  const place = await findPlace(req.params.placeId);
  const messageId = toId(req.body?.messageId);
  if (!messageId) throw httpError(400, 'messageId requis');
  const [read] = await RpRead.findOrCreate({ where: { userId: req.user.id, placeId: place.id }, defaults: { lastMessageId: messageId } });
  if (read.lastMessageId < messageId) await read.update({ lastMessageId: messageId });
  res.json({ placeId: place.id, lastMessageId: Math.max(read.lastMessageId, messageId) });
});

// ---------------------------------------------------------------------------
// Vue d'ensemble (page Roleplay, fiches)
// ---------------------------------------------------------------------------

/**
 * Activité d'un univers : lieux avec des messages (personnages du plus récent au plus ancien, nombre de messages
 * non lus par le compte connecté, hors ses propres messages), et toutes les scènes.
 */
/**
 * Lieu actuel de chaque personnage de l'univers : celui de son dernier message dans un fil (hors messages hors fil,
 * comme les déplacements : voir travelsOf). [{ characterId, placeId, since }], les plus récemment arrivés d'abord.
 */
async function characterPositions(universeId) {
  const [rows] = await sequelize.query(
    `SELECT characterId, placeId, since
       FROM (SELECT mc.characterId, m.placeId, m.createdAt AS since, ${KEY} AS readingKey,
                    ROW_NUMBER() OVER (PARTITION BY mc.characterId ORDER BY ${KEY} DESC, m.id DESC) AS rank_
               FROM rp_messages m JOIN rp_message_characters mc ON mc.messageId = m.id
              WHERE m.universe_id = :universeId AND m.offThread = 0 AND m.placeId IS NOT NULL AND mc.characterId > 0) ranked
      WHERE rank_ = 1
      ORDER BY readingKey DESC`,
    { replacements: { universeId } },
  );
  return rows;
}

// GET /roleplay/positions?universe_id= : où se trouvent les personnages (fiches, lieux)
exports.positions = handle('positions', async (req, res) => {
  const universeId = toId(req.query.universe_id);
  if (!universeId) throw httpError(400, 'Paramètre universe_id requis');
  res.json(await characterPositions(universeId));
});

exports.overview = handle('overview', async (req, res) => {
  const universeId = toId(req.query.universe_id);
  if (!universeId) throw httpError(400, 'Paramètre universe_id requis');
  const places = await RpMessage.findAll({
    attributes: ['placeId', [fn('COUNT', col('id')), 'count'], [fn('MAX', col('createdAt')), 'lastAt']],
    where: { universe_id: universeId, offThread: false },
    group: ['placeId'],
    raw: true,
  });
  const [speakers] = await sequelize.query(
    `SELECT m.placeId, mc.characterId, MAX(${KEY}) AS lastMessage
       FROM rp_messages m JOIN rp_message_characters mc ON mc.messageId = m.id
      WHERE m.universe_id = :universeId AND m.offThread = 0 GROUP BY m.placeId, mc.characterId ORDER BY lastMessage DESC`,
    { replacements: { universeId } },
  );
  const [unread] = await sequelize.query(
    `SELECT m.placeId, COUNT(*) AS unread
       FROM rp_messages m LEFT JOIN rp_reads r ON r.placeId = m.placeId AND r.userId = :userId
      WHERE m.universe_id = :universeId AND m.offThread = 0 AND m.id > COALESCE(r.lastMessageId, 0) AND (m.userId IS NULL OR m.userId <> :userId)
      GROUP BY m.placeId`,
    { replacements: { universeId, userId: req.user.id } },
  );
  const positions = await characterPositions(universeId);
  const scenes = await RpScene.findAll({ where: { universe_id: universeId }, order: [['id', 'DESC']] });
  res.json({
    places: places.map((p) => ({
      placeId: p.placeId,
      count: Number(p.count),
      unread: Number(unread.find((u) => u.placeId === p.placeId)?.unread || 0),
      lastAt: p.lastAt,
      characterIds: speakers.filter((s) => s.placeId === p.placeId).map((s) => s.characterId),
      // Personnages présents (dernier message ici), les plus récemment arrivés d'abord
      presentIds: positions.filter((s) => s.placeId === p.placeId).map((s) => s.characterId),
    })),
    scenes: await serializeScenes(scenes),
  });
});

/**
 * Sons joués dans les scènes de l'univers (page « Sons » du module Son), du plus ancien au plus récent :
 * ambiances (/ambiance avec un son joint) et sons joints aux messages.
 */
exports.sceneSounds = handle('sceneSounds', async (req, res) => {
  const universeId = toId(req.query.universe_id);
  if (!universeId) throw httpError(400, 'Paramètre universe_id requis');
  const messages = await RpMessage.findAll({
    where: { universe_id: universeId, sceneId: { [Op.ne]: null }, soundPath: { [Op.ne]: null } },
    attributes: ['id', 'sceneId', 'soundPath', 'effect', 'createdAt'],
    order: [[READING_KEY, 'ASC'], ['id', 'ASC']],
    raw: true,
  });
  res.json(messages.map((m) => ({
    id: m.id,
    sceneId: m.sceneId,
    soundPath: m.soundPath,
    kind: m.effect?.startsWith('ambience') ? 'ambience' : 'sound',
    createdAt: m.createdAt,
  })));
});

/** Roleplay d'un personnage : scènes où il apparaît. */
exports.characterActivity = handle('characterActivity', async (req, res) => {
  const characterId = toId(req.params.characterId);
  const [sceneRows] = await sequelize.query(
    `SELECT DISTINCT m.sceneId FROM rp_messages m JOIN rp_message_characters mc ON mc.messageId = m.id
      WHERE mc.characterId = :characterId AND m.sceneId IS NOT NULL`,
    { replacements: { characterId } },
  );
  const scenes = sceneRows.length ? await RpScene.findAll({ where: { id: sceneRows.map((r) => r.sceneId) }, order: [['id', 'DESC']] }) : [];
  res.json({ scenes: await serializeScenes(scenes) });
});

/**
 * Ids des scènes de liens d'un même épisode, dans l'ordre de l'épisode : position choisie, puis (liens sans
 * position, d'avant ce choix) ordre chronologique.
 */
async function orderedSceneIds(links) {
  const compare = await chronological(links.map((l) => l.sceneId));
  return [...links]
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || compare(a.sceneId, b.sceneId))
    .map((l) => l.sceneId);
}

/** Scènes d'un épisode, sérialisées, dans l'ordre de l'épisode. */
async function serializeEpisodeScenes(episodeId) {
  const links = await RpSceneEpisode.findAll({ where: { episodeId }, raw: true });
  if (!links.length) return [];
  const ids = await orderedSceneIds(links);
  const scenes = await RpScene.findAll({ where: { id: ids } });
  return serializeScenes(ids.map((id) => scenes.find((s) => s.id === id)));
}

/** Scènes rattachées à un épisode, dans l'ordre de l'épisode. */
exports.episodeScenes = handle('episodeScenes', async (req, res) => {
  res.json(await serializeEpisodeScenes(toId(req.params.episodeId)));
});

/**
 * Remplace les scènes rattachées à un épisode : { sceneIds } (scènes de l'univers de l'épisode uniquement),
 * dans l'ordre voulu pour l'épisode.
 */
exports.setEpisodeScenes = handle('setEpisodeScenes', async (req, res) => {
  const episode = await Episode.findByPk(toId(req.params.episodeId), { attributes: ['id', 'universe_id'] });
  if (!episode) throw httpError(404, 'Épisode non trouvé');
  const wanted = [...new Set(toIds(req.body?.sceneIds))];
  const allowed = wanted.length
    ? new Set((await RpScene.findAll({ where: { id: wanted, universe_id: episode.universe_id }, attributes: ['id'], raw: true })).map((s) => s.id))
    : new Set();
  const sceneIds = wanted.filter((id) => allowed.has(id));
  await sequelize.transaction(async (transaction) => {
    await RpSceneEpisode.destroy({ where: { episodeId: episode.id }, transaction });
    if (sceneIds.length) {
      await RpSceneEpisode.bulkCreate(sceneIds.map((sceneId, position) => ({ sceneId, episodeId: episode.id, position })), { transaction });
    }
  });
  res.json(await serializeEpisodeScenes(episode.id));
});

// ---------------------------------------------------------------------------
// Scènes
// ---------------------------------------------------------------------------

/** Une scène et tous ses messages (lecture), avec le fond et l'ambiance en vigueur à son début. */
exports.getScene = handle('getScene', async (req, res) => {
  const scene = await RpScene.findByPk(toId(req.params.id));
  if (!scene) throw httpError(404, 'Scène non trouvée');
  const list = await messages.listMessages({ sceneId: scene.id });
  const [serialized] = await serializeScenes([scene]);
  // Fond / ambiance en vigueur au début de la scène (vue « visual novel »)
  const before = scene.standalone ? { background: null, ambience: null } : await effectsBefore(scene.placeId, list[0]);
  res.json({ ...serialized, messages: list, effectsBefore: before });
});

/** Comparateur de scènes (ids) dans l'ordre chronologique : premier message, puis id (scènes vides à la fin). */
async function chronological(sceneIds) {
  const rows = sceneIds.length
    ? await RpMessage.findAll({ attributes: ['sceneId', [fn('MIN', READING_KEY), 'first']], where: { sceneId: sceneIds }, group: ['sceneId'], raw: true })
    : [];
  const first = new Map(rows.map((r) => [r.sceneId, Number(r.first)]));
  return (a, b) => (first.get(a) ?? Infinity) - (first.get(b) ?? Infinity) || a - b;
}

/** Histoire de l'univers, avec ses épisodes (de quoi établir l'ordre de lecture), ou null. */
const findStory = (storyId) =>
  Story.findByPk(storyId, {
    attributes: ['id', 'name', 'universe_id'],
    include: [{ model: Episode, as: 'episodes', attributes: ['id', 'title', 'order', 'contentMode'], through: { attributes: [] } }],
  });

/**
 * Ordre de lecture d'une histoire, épisode après épisode : les scènes de roleplay d'un épisode fait de scènes, ou
 * l'épisode lui-même s'il est raconté par un récit écrit (avec au moins un message hors HRP).
 * [{ kind: 'scene', sceneId, title, episode: { id, title } } | { kind: 'episode', episodeId, title, episode }]
 * Une scène n'y est qu'une fois (dans le premier épisode qui la contient). Épisode d'avant le choix du contenu
 * (`contentMode` null) : son récit, puis ses scènes.
 */
async function storyReadingOrder(story) {
  const episodes = [...story.episodes].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.id - b.id);
  const episodeIds = episodes.map((e) => e.id);
  const links = episodes.length ? await RpSceneEpisode.findAll({ where: { episodeId: episodeIds }, raw: true }) : [];
  const sceneIds = [...new Set(links.map((l) => l.sceneId))];
  const compare = await chronological(sceneIds);
  const titles = new Map(
    (sceneIds.length ? await RpScene.findAll({ where: { id: sceneIds }, attributes: ['id', 'title'], raw: true }) : []).map((s) => [s.id, s.title]),
  );
  // Épisodes dont le récit a de quoi se lire
  const written = new Set(
    (episodes.length
      ? await RpMessage.findAll({ attributes: ['episodeId'], where: { episodeId: episodeIds, isHrp: false }, group: ['episodeId'], raw: true })
      : []
    ).map((r) => r.episodeId),
  );
  const seen = new Set();
  const list = [];
  for (const episode of episodes) {
    const ref = { id: episode.id, title: episode.title };
    const mode = episode.contentMode;
    if (mode !== 'scenes' && written.has(episode.id)) list.push({ kind: 'episode', episodeId: episode.id, title: episode.title, episode: ref });
    if (mode === 'narrative') continue;
    // Dans un épisode : l'ordre choisi pour ses scènes, sinon l'ordre chronologique
    const ids = links
      .filter((l) => l.episodeId === episode.id)
      .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || compare(a.sceneId, b.sceneId))
      .map((l) => l.sceneId);
    for (const sceneId of ids) {
      if (seen.has(sceneId)) continue;
      seen.add(sceneId);
      list.push({ kind: 'scene', sceneId, title: titles.get(sceneId), episode: ref });
    }
  }
  return list;
}

/** Ordre de lecture d'une histoire (voir storyReadingOrder) : { story: { id, name }, entries }. */
exports.storyReading = handle('storyReading', async (req, res) => {
  const story = await findStory(toId(req.params.storyId));
  if (!story) throw httpError(404, 'Histoire non trouvée');
  res.json({ story: { id: story.id, name: story.name }, entries: await storyReadingOrder(story) });
});

/**
 * Lectures précédente et suivante d'une scène (?story=<id> : dans l'ordre de lecture de cette histoire, si la scène
 * en fait partie — scènes et épisodes à récit écrit ; sinon dans l'ordre chronologique des scènes de l'univers) :
 * { story: { id, name } | null, position, total, previous, next }
 * (previous / next : { kind: 'scene' | 'episode', id, title, episode? } ou null).
 */
exports.sceneNeighbours = handle('sceneNeighbours', async (req, res) => {
  const scene = await RpScene.findByPk(toId(req.params.id), { attributes: ['id', 'universe_id'] });
  if (!scene) throw httpError(404, 'Scène non trouvée');

  let list = null;
  let story = null;
  const storyId = toId(req.query.story);
  if (storyId) {
    const found = await findStory(storyId);
    if (found && found.universe_id === scene.universe_id) {
      const order = await storyReadingOrder(found);
      if (order.some((s) => s.kind === 'scene' && s.sceneId === scene.id)) {
        list = order;
        story = { id: found.id, name: found.name };
      }
    }
  }
  if (!list) {
    const rows = await RpScene.findAll({ where: { universe_id: scene.universe_id }, attributes: ['id', 'title'], raw: true });
    const compare = await chronological(rows.map((s) => s.id));
    list = rows.sort((a, b) => compare(a.id, b.id)).map((s) => ({ kind: 'scene', sceneId: s.id, title: s.title }));
  }

  const i = list.findIndex((s) => s.kind === 'scene' && s.sceneId === scene.id);
  const around = [list[i - 1], list[i + 1]];
  const describe = (entry) =>
    entry ? { kind: entry.kind, id: entry.kind === 'scene' ? entry.sceneId : entry.episodeId, title: entry.title, episode: entry.episode || null } : null;
  res.json({ story, position: i + 1, total: list.length, previous: describe(around[0]), next: describe(around[1]) });
});

/** Rattache des messages (du fil du même lieu) à une scène. `silent` : ce n'est pas une modification du message. */
const assignMessages = (placeId, messageIds, sceneId, transaction) =>
  messageIds.length ? RpMessage.update({ sceneId }, { where: { id: messageIds, placeId, offThread: false }, transaction, silent: true }) : null;

/** Épisodes d'une scène (épisodes de l'univers du lieu uniquement). */
async function setEpisodes(scene, episodeIds, transaction) {
  const episodes = episodeIds.length
    ? await Episode.findAll({ where: { id: episodeIds, universe_id: scene.universe_id }, attributes: ['id'], transaction })
    : [];
  const kept = episodes.map((e) => e.id);
  // Liens conservés : gardent leur place dans l'épisode
  await RpSceneEpisode.destroy({ where: { sceneId: scene.id, ...(kept.length && { episodeId: { [Op.notIn]: kept } }) }, transaction });
  const existing = new Set((await RpSceneEpisode.findAll({ where: { sceneId: scene.id }, attributes: ['episodeId'], raw: true, transaction })).map((l) => l.episodeId));
  const added = kept.filter((id) => !existing.has(id));
  if (!added.length) return;
  // Nouveaux liens : à la fin de l'épisode si ses scènes ont un ordre choisi (sinon ordre chronologique)
  const last = await RpSceneEpisode.findAll({
    attributes: ['episodeId', [fn('MAX', col('position')), 'last']],
    where: { episodeId: added },
    group: ['episodeId'],
    raw: true,
    transaction,
  });
  const lastOf = new Map(last.map((r) => [r.episodeId, r.last]));
  await RpSceneEpisode.bulkCreate(
    added.map((episodeId) => ({ sceneId: scene.id, episodeId, position: lastOf.get(episodeId) == null ? null : Number(lastOf.get(episodeId)) + 1 })),
    { transaction },
  );
}

const cleanTitle = (title) => {
  const text = typeof title === 'string' ? title.trim().slice(0, 255) : '';
  if (!text) throw httpError(400, 'Le titre de la scène est requis.');
  return text;
};

/** { placeId, title, description?, standalone?, messageIds?, episodeIds? } (scène hors roleplay : pas de messageIds, elle s'écrit ensuite) */
exports.createScene = handle('createScene', async (req, res) => {
  const place = await findPlace(req.body?.placeId);
  const title = cleanTitle(req.body?.title);
  const id = await sequelize.transaction(async (transaction) => {
    const scene = await RpScene.create(
      {
        placeId: place.id, universe_id: place.universe_id, title, description: req.body?.description?.trim() || null,
        standalone: req.body?.standalone === true, createdBy: req.user.id,
      },
      { transaction },
    );
    if (!scene.standalone) await assignMessages(place.id, toIds(req.body?.messageIds), scene.id, transaction);
    if (req.body?.episodeIds) await setEpisodes(scene, toIds(req.body.episodeIds), transaction);
    return scene.id;
  });
  broadcast(place.id, { type: 'scenes:changed' });
  const [scene] = await serializeScenes([await RpScene.findByPk(id)]);
  res.status(201).json(scene);
});

/** { title?, description?, episodeIds?, addMessageIds?, removeMessageIds? } */
exports.updateScene = handle('updateScene', async (req, res) => {
  const scene = await RpScene.findByPk(toId(req.params.id));
  if (!scene) throw httpError(404, 'Scène non trouvée');
  const body = req.body || {};
  if (scene.standalone && (toIds(body.addMessageIds).length || toIds(body.removeMessageIds).length)) {
    throw httpError(400, 'Une scène hors roleplay s’écrit directement : ses messages ne viennent pas des fils.');
  }
  await sequelize.transaction(async (transaction) => {
    const data = {};
    if (body.title !== undefined) data.title = cleanTitle(body.title);
    if (body.description !== undefined) data.description = body.description?.trim() || null;
    if (Object.keys(data).length) await scene.update(data, { transaction });
    if (body.episodeIds !== undefined) await setEpisodes(scene, toIds(body.episodeIds), transaction);
    await assignMessages(scene.placeId, toIds(body.addMessageIds), scene.id, transaction);
    const removed = toIds(body.removeMessageIds);
    if (removed.length) await RpMessage.update({ sceneId: null }, { where: { id: removed, sceneId: scene.id }, transaction, silent: true });
  });
  broadcast(scene.placeId, { type: 'scenes:changed' });
  const [serialized] = await serializeScenes([await RpScene.findByPk(scene.id)]);
  res.json(serialized);
});

exports.deleteScene = handle('deleteScene', async (req, res) => {
  const scene = await RpScene.findByPk(toId(req.params.id));
  if (!scene) throw httpError(404, 'Scène non trouvée');
  if (!isAdmin(req.user) && scene.createdBy !== req.user.id) throw httpError(403, 'Seul le créateur de la scène peut la supprimer.');
  const { id, placeId } = scene;
  // Scène hors roleplay : ses messages n'existent que par elle
  if (scene.standalone) await messages.destroyMessages({ sceneId: id, offThread: true });
  await scene.destroy(); // scène du roleplay : les messages restent dans le fil (sceneId → NULL)
  broadcast(placeId, { type: 'scenes:changed' });
  res.json({ id });
});
