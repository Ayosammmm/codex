/**
 * Lecture, import, duplication et suppression complète d'un univers.
 *
 * Toutes ces opérations reposent sur la même description des tables :
 * - ENTITY_TABLES : tables possédant un `universe_id` (ordre = ordre d'insertion)
 * - JOIN_TABLES   : tables de liaison entre entités
 * - les photos d'album (entity_photos), liées par (entityType, entityId)
 * - les liens entité ↔ collection (entity_collections), liés par (collectionId, entityType, entityId)
 *
 * Format des données exportées (voir aussi services/universeArchive.js pour l'archive ZIP) :
 * {
 *   format: 'codex-universe', version, exportedAt,
 *   universe: { name, description, theme, colors, ... },
 *   entities: { characters: [...], places: [...], ... },
 *   joins:    { characters_groups: [...], ... },
 *   photos:   [...],
 *   collectionLinks: [...],
 *   metadata: [...],          // champs ajoutés par les mods aux entités de base (entity_metadata)
 *   files:    { '/uploads/...': 'data:image/png;base64,...' }   // anciens exports JSON (version 1) uniquement
 * }
 */
const fs = require('fs');
const path = require('path');
const { Op } = require('sequelize');
const sequelize = require('../config/database');

const Univers = require('../models/Univers');
const Character = require('../models/Character');
const CharacterForm = require('../models/CharacterForm');
const Place = require('../models/Place');
const Group = require('../models/Group');
const Specie = require('../models/Specie');
const Gender = require('../models/Gender');
const Status = require('../models/Status');
const Alignment = require('../models/Alignment');
const PowerRank = require('../models/PowerRank');
const PlaceType = require('../models/PlaceType');
const GroupType = require('../models/GroupType');
const Creature = require('../models/Creature');
const Story = require('../models/Story');
const Episode = require('../models/Episode');
const Event = require('../models/Event');
const EntityPhoto = require('../models/EntityPhoto');
const Collection = require('../models/Collection');
const EntityCollection = require('../models/EntityCollection');
const User = require('../models/User');
const { RpScene, RpMessage } = require('../models/Roleplay');
const { CustomEntity, EntityMetadata, ModRecord } = require('../models/Mod');
const { RICH_FIELDS } = require('./richLinks');

const FORMAT = 'codex-universe';
const UPLOADS_ROOT = path.resolve(__dirname, '..', 'uploads');
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.svg', '.bmp']);
// Fichiers copiés avec un univers : images et sons (module « Son »)
const MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...require('../middlewares/upload').AUDIO_EXTENSIONS]);

// refs     : colonne -> clé de la table référencée
// selfRef  : colonne de hiérarchie (parent dans la même table)
// files    : colonnes contenant un chemin d'image
// users    : colonnes contenant un id de compte (vidées à l'import si le compte n'existe pas sur ce serveur)
// keepTimestamps : dates de création / modification conservées (messages)
// readingOrder : messages recréés dans leur ordre de lecture, COALESCE(sortKey, id), sans sortKey. La clé d'ordre d'un
//   message inséré entre deux autres (ex. 177.5) se réfère aux anciens ids : recopiée telle quelle, elle placerait le
//   message ailleurs une fois les ids renumérotés. Les nouveaux ids, croissants, suivent l'ordre de lecture d'origine.
// jsonRefs : colonnes JSON pouvant contenir des références { type, id } vers des entités (données des mods)
const ENTITY_TABLES = [
  { key: 'genders', model: Gender },
  { key: 'statuses', model: Status },
  { key: 'alignments', model: Alignment },
  { key: 'powerRanks', model: PowerRank },
  { key: 'placeTypes', model: PlaceType },
  { key: 'groupTypes', model: GroupType },
  { key: 'collections', model: Collection },
  { key: 'species', model: Specie, selfRef: 'parentId', files: ['image', 'background'] },
  { key: 'places', model: Place, selfRef: 'parentId', refs: { placeTypeId: 'placeTypes' }, files: ['banner', 'background', 'mapImage', 'themeSound', 'ambientSound'] },
  { key: 'groups', model: Group, selfRef: 'parentId', refs: { groupTypeId: 'groupTypes' }, files: ['image', 'banner', 'background', 'themeSound'] },
  {
    key: 'characters', model: Character, files: ['avatar', 'background', 'themeSound'],
    refs: { sexe_id: 'genders', statut_id: 'statuses', rank_id: 'powerRanks', alignment_id: 'alignments' },
  },
  {
    key: 'characterForms', model: CharacterForm, files: ['avatar', 'background', 'themeSound'],
    refs: { character_id: 'characters', sexe_id: 'genders', statut_id: 'statuses', rank_id: 'powerRanks', alignment_id: 'alignments' },
  },
  { key: 'creatures', model: Creature, refs: { powerRankId: 'powerRanks' }, files: ['image', 'background'] },
  { key: 'stories', model: Story, files: ['image', 'background'] },
  { key: 'episodes', model: Episode, files: ['background'] },
  { key: 'events', model: Event, files: ['image', 'background'] },
  { key: 'customEntities', model: CustomEntity, selfRef: 'parentId', files: ['image', 'background'], jsonRefs: ['data'], keepTimestamps: true },
  { key: 'rpScenes', model: RpScene, refs: { placeId: 'places' }, users: ['createdBy'], keepTimestamps: true },
  { key: 'rpMessages', model: RpMessage, refs: { placeId: 'places', sceneId: 'rpScenes', episodeId: 'episodes' }, users: ['userId'], keepTimestamps: true, readingOrder: true, files: ['imagePath', 'soundPath'] },
  { key: 'modRecords', model: ModRecord, users: ['createdBy'], keepTimestamps: true, jsonRefs: ['data'] },
];

// La première colonne sert de filtre à l'export
const JOIN_TABLES = [
  { table: 'characters_groups', refs: { character_id: 'characters', group_id: 'groups' } },
  { table: 'characters_places', refs: { character_id: 'characters', place_id: 'places' } },
  { table: 'characters_species', refs: { character_id: 'characters', specie_id: 'species' } },
  { table: 'character_forms_species', refs: { form_id: 'characterForms', specie_id: 'species' } },
  { table: 'character_relations', refs: { character1_id: 'characters', character2_id: 'characters' } },
  { table: 'groups_places', refs: { group_id: 'groups', place_id: 'places' } },
  { table: 'creature_places', refs: { creatureId: 'creatures', placeId: 'places' } },
  { table: 'stories_episodes', refs: { story_id: 'stories', episode_id: 'episodes' } },
  { table: 'episodes_characters', refs: { episode_id: 'episodes', character_id: 'characters' } },
  { table: 'episodes_places', refs: { episode_id: 'episodes', place_id: 'places' } },
  { table: 'episodes_events', refs: { episode_id: 'episodes', event_id: 'events' } },
  { table: 'events_characters', refs: { event_id: 'events', character_id: 'characters' } },
  { table: 'events_places', refs: { event_id: 'events', place_id: 'places' } },
  { table: 'events_groups', refs: { event_id: 'events', group_id: 'groups' } },
  { table: 'rp_message_characters', refs: { messageId: 'rpMessages', characterId: 'characters' }, optionalRefs: { formId: 'characterForms' } },
  { table: 'rp_scene_episodes', refs: { sceneId: 'rpScenes', episodeId: 'episodes' } },
];

const PHOTO_ENTITY_TABLES = { character: 'characters', creature: 'creatures', place: 'places', group: 'groups', specie: 'species', custom: 'customEntities' };
// Entités pouvant être rangées dans une collection
const COLLECTION_ENTITY_TABLES = { ...PHOTO_ENTITY_TABLES, story: 'stories', event: 'events' };
// Références { type, id } dans les données des mods (et entités portant des métadonnées)
const REF_ENTITY_TABLES = { ...COLLECTION_ENTITY_TABLES, episode: 'episodes' };
const UNIVERSE_FILES = ['logo', 'banner', 'background'];
const UNIVERSE_FIELDS = [
  'name', 'description', 'theme', 'colors', 'backgroundColor', 'scrimColor', 'modules', 'mods',
  'personalityModuleEnabled', 'bestiaryEnabled', 'storiesEnabled',
];

// ---------------------------------------------------------------------------
// Fichiers
// ---------------------------------------------------------------------------

const isLocalUpload = (p) => typeof p === 'string' && p.startsWith('/uploads/');

/** Chemin absolu d'un fichier /uploads/..., ou null s'il sort du dossier uploads. */
const resolveUpload = (uploadPath) => {
  if (!isLocalUpload(uploadPath)) return null;
  const abs = path.resolve(UPLOADS_ROOT, uploadPath.slice('/uploads/'.length));
  return abs.startsWith(UPLOADS_ROOT + path.sep) ? abs : null;
};

const readUploadFromDisk = (uploadPath) => {
  const abs = resolveUpload(uploadPath);
  if (!abs || !fs.existsSync(abs)) return null;
  return fs.readFileSync(abs);
};

const fromDataUrl = (dataUrl) => {
  const match = typeof dataUrl === 'string' && dataUrl.match(/^data:[^;,]+;base64,(.*)$/s);
  return match ? Buffer.from(match[1], 'base64') : null;
};

const unlinkQuietly = (abs) => {
  try {
    if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
  } catch (err) {
    console.error(`Impossible de supprimer ${abs}:`, err.message);
  }
};

/** Supprime un fichier /uploads/... du disque (ignore les URL externes). */
const deleteUpload = (uploadPath) => unlinkQuietly(resolveUpload(uploadPath));

/**
 * Crée une copie d'un fichier sous un nouveau nom, dans le même sous-dossier d'uploads.
 * - URL externe : conservée telle quelle
 * - fichier introuvable / chemin invalide : null
 */
const makeFileCopier = (readFile, written) => (uploadPath) => {
  if (!uploadPath) return null;
  if (!isLocalUpload(uploadPath)) return /^https?:\/\//.test(uploadPath) ? uploadPath : null;

  const original = resolveUpload(uploadPath);
  const ext = path.extname(uploadPath).toLowerCase();
  if (!original || !MEDIA_EXTENSIONS.has(ext)) return null;

  const buffer = readFile(uploadPath);
  if (!buffer) return null;

  const dir = path.dirname(original);
  fs.mkdirSync(dir, { recursive: true });
  // Nom d'origine conservé (sans son préfixe horodaté) : les sons affichent ce nom dans l'interface
  const base = path.basename(uploadPath).replace(/^\d+-/, '') || `fichier${ext}`;
  let stamp = Date.now();
  let target;
  // Préfixe numérique unique (plusieurs fichiers du même nom dans la même milliseconde)
  while (fs.existsSync((target = path.join(dir, `${stamp}-${base}`)))) stamp++;
  fs.writeFileSync(target, buffer, { flag: 'wx' });
  written.push(target);

  return '/uploads/' + path.relative(UPLOADS_ROOT, target).split(path.sep).join('/');
};

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

const plainUniverse = (universe) => {
  const json = universe.toJSON();
  // `id` : seulement pour reconnaître, à l'import, les liens vers les pages de cet univers (voir remapRichLinks)
  const out = { id: json.id };
  for (const field of [...UNIVERSE_FIELDS, ...UNIVERSE_FILES]) out[field] = json[field] ?? null;
  return out;
};

/** Toutes les données d'un univers (sans les fichiers). */
const collectUniverse = async (universeId, { transaction } = {}) => {
  const universe = await Univers.findByPk(universeId, { transaction });
  if (!universe) return null;

  const entities = {};
  const ids = {};
  for (const { key, model } of ENTITY_TABLES) {
    entities[key] = await model.findAll({ where: { universe_id: universeId }, raw: true, transaction });
    ids[key] = entities[key].map((row) => row.id);
  }

  const joins = {};
  for (const { table, refs } of JOIN_TABLES) {
    const [filterColumn, filterTable] = Object.entries(refs)[0];
    if (!ids[filterTable].length) {
      joins[table] = [];
      continue;
    }
    const [rows] = await sequelize.query(
      `SELECT * FROM \`${table}\` WHERE \`${filterColumn}\` IN (:ids)`,
      { replacements: { ids: ids[filterTable] }, transaction },
    );
    joins[table] = rows;
  }

  const photoConditions = Object.entries(PHOTO_ENTITY_TABLES)
    .filter(([, key]) => ids[key].length)
    .map(([entityType, key]) => ({ entityType, entityId: { [Op.in]: ids[key] } }));
  const photos = photoConditions.length
    ? await EntityPhoto.findAll({ where: { [Op.or]: photoConditions }, raw: true, transaction })
    : [];

  const collectionLinks = ids.collections.length
    ? await EntityCollection.findAll({ where: { collectionId: { [Op.in]: ids.collections } }, raw: true, transaction })
    : [];

  const metadata = await EntityMetadata.findAll({ where: { universe_id: universeId }, raw: true, transaction });

  return { universe: plainUniverse(universe), entities, joins, photos, collectionLinks, metadata };
};

/** Liste de tous les chemins d'images référencés par un univers. */
const listFiles = (data) => {
  const files = UNIVERSE_FILES.map((f) => data.universe[f]);
  for (const { key, files: fileColumns = [] } of ENTITY_TABLES) {
    for (const row of data.entities[key] || []) {
      for (const column of fileColumns) files.push(row[column]);
    }
  }
  for (const photo of data.photos || []) files.push(photo.imagePath);
  return [...new Set(files.filter(isLocalUpload))];
};

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const parseJson = (value) => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
};

/**
 * Copie d'une valeur JSON dont les références { type, id } sont renvoyées vers les nouvelles entités.
 * Une référence vers une entité absente de l'import est retirée (des listes) ou mise à null.
 */
const remapRefs = (value, idMaps) => {
  if (Array.isArray(value)) {
    return value.map((v) => remapRefs(v, idMaps)).filter((v, i) => v !== null || value[i] === null);
  }
  if (!value || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  if (keys.length === 2 && REF_ENTITY_TABLES[value.type] && Number.isInteger(value.id)) {
    const id = idMaps[REF_ENTITY_TABLES[value.type]]?.get(value.id);
    return id ? { type: value.type, id } : null;
  }
  return Object.fromEntries(keys.map((k) => [k, remapRefs(value[k], idMaps)]));
};

// ---------------------------------------------------------------------------
// Liens vers les fiches dans les textes riches (liens automatiques, voir frontend/src/utils/autoLink.js)
// ---------------------------------------------------------------------------

/** Même règle que frontend/src/utils/universe.js (slugify, universeRef). */
const slugify = (text = '') => String(text)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');
const universeRef = (universe) => [universe.id, slugify(universe.name)].filter(Boolean).join('-');

// Segment d'URL suivi d'un id de fiche → table (ex. /personnages/12, /roleplay/scenes/4, /histoires/3/episodes/7)
const LINK_SEGMENT_TABLES = {
  personnages: 'characters', lieux: 'places', groupes: 'groups', especes: 'species', bestiaire: 'creatures',
  histoires: 'stories', episodes: 'episodes', evenements: 'events', scenes: 'rpScenes',
};

/** Chemin d'une page de l'univers (« /personnages/12/modifier ») avec les ids des nouvelles fiches. */
const remapLinkPath = (subPath, idMaps) => {
  const parts = subPath.split('/');
  return parts.map((part, i) => {
    if (!/^\d+$/.test(part)) return part;
    // Entités des mods : /mods/<modId>/<chemin>/<id>
    const table = parts[1] === 'mods' && i === 4 ? 'customEntities' : LINK_SEGMENT_TABLES[parts[i - 1]];
    return String(idMaps[table]?.get(Number(part)) ?? part);
  }).join('/');
};

/**
 * HTML dont les liens vers les pages de l'univers d'origine (« /univers/<id>-<nom>/… ») mènent au nouvel univers et
 * aux nouvelles fiches. `sourceId` inconnu (anciens exports) : tous les liens /univers/… sont considérés comme internes.
 */
const remapRichLinks = (html, { idMaps, sourceId, targetRef }) => {
  if (typeof html !== 'string' || !html.includes('/univers/')) return html;
  return html.replace(/(href=["'])\/univers\/([^/"'?#]+)([^"'?#]*)/g, (match, start, ref, subPath) => {
    if (sourceId && Number.parseInt(ref, 10) !== Number(sourceId)) return match;
    return `${start}/univers/${targetRef}${remapLinkPath(subPath, idMaps)}`;
  });
};

const withoutKeys = (row, keys) => {
  const out = { ...row };
  for (const key of keys) delete out[key];
  return out;
};

const sanitizeUniverseData = (source, copyFile, nameOverride) => {
  const data = {};
  for (const field of UNIVERSE_FIELDS) {
    if (source[field] !== undefined) data[field] = source[field];
  }
  for (const field of ['modules', 'colors', 'mods']) {
    if (typeof data[field] === 'string') {
      try { data[field] = JSON.parse(data[field]); } catch { data[field] = null; }
    }
  }
  data.name = (nameOverride || source.name || '').toString().trim() || 'Univers importé';
  if (!data.theme) delete data.theme;
  for (const field of UNIVERSE_FILES) data[field] = copyFile(source[field]);
  return data;
};

/**
 * Crée un nouvel univers à partir de données exportées.
 * @param {object} data           Données au format d'export (ou issues de collectUniverse)
 * @param {object} options
 * @param {function} options.readFile     (uploadPath) => Buffer|null
 * @param {string}   [options.name]       Nom imposé au nouvel univers
 * @param {object}   [options.transaction] Transaction externe (sinon une transaction est créée)
 */
const importUniverse = async (data, { readFile, name, transaction: outerTransaction } = {}) => {
  if (!data || typeof data !== 'object' || !data.universe || !data.entities) {
    const error = new Error("Le fichier n'est pas un export d'univers valide.");
    error.status = 400;
    throw error;
  }
  if (data.format && data.format !== FORMAT) {
    const error = new Error(`Format inconnu : ${data.format}`);
    error.status = 400;
    throw error;
  }

  // Fichiers copiés par la tentative en cours (supprimés si elle échoue)
  let written = [];
  let copyFile = makeFileCopier(readFile, written);

  const run = async (transaction) => {
    const universe = await Univers.create(sanitizeUniverseData(data.universe, copyFile, name), { transaction });

    const idMaps = {};
    // Comptes existants sur ce serveur (un export peut venir d'une autre installation)
    const userIds = new Set((await User.findAll({ attributes: ['id'], raw: true, transaction })).map((u) => u.id));

    const withJsonRefs = [];
    const withRichTexts = []; // textes riches pouvant contenir des liens vers les fiches
    for (const { key, model, refs = {}, selfRef, files = [], users = [], keepTimestamps, readingOrder, jsonRefs = [] } of ENTITY_TABLES) {
      const map = new Map();
      idMaps[key] = map;
      const pendingParents = [];

      const readingKey = (row) => row.sortKey ?? row.id;
      const rows = readingOrder ? [...(data.entities[key] || [])].sort((a, b) => readingKey(a) - readingKey(b) || a.id - b.id) : data.entities[key] || [];
      for (const row of rows) {
        const values = withoutKeys(row, ['id', 'universe_id', ...(keepTimestamps ? [] : ['createdAt', 'updatedAt'])]);
        if (readingOrder) values.sortKey = null;
        for (const column of users) if (!userIds.has(values[column])) values[column] = null;
        for (const [column, refKey] of Object.entries(refs)) {
          values[column] = values[column] == null ? null : idMaps[refKey].get(values[column]) ?? null;
        }
        if (selfRef) {
          if (values[selfRef] != null) pendingParents.push({ oldId: row.id, oldParent: values[selfRef] });
          values[selfRef] = null;
        }
        for (const column of files) values[column] = copyFile(values[column]);
        for (const column of jsonRefs) values[column] = parseJson(values[column]);

        // `silent` : garde la date de modification d'origine
        const created = await model.create({ ...values, universe_id: universe.id }, { transaction, silent: Boolean(keepTimestamps) });
        map.set(row.id, created.id);
        if (jsonRefs.length) withJsonRefs.push({ model, id: created.id, values, jsonRefs });
        const richFields = (RICH_FIELDS[key]?.fields || []).filter((f) => typeof values[f] === 'string' && values[f].includes('/univers/'));
        if (richFields.length) withRichTexts.push({ model, id: created.id, values, richFields });
      }

      for (const { oldId, oldParent } of pendingParents) {
        const parentId = map.get(oldParent);
        if (parentId) await model.update({ [selfRef]: parentId }, { where: { id: map.get(oldId) }, transaction });
      }
    }

    // Références des données de mods : toutes les entités existent maintenant
    for (const { model, id, values, jsonRefs } of withJsonRefs) {
      const patch = Object.fromEntries(jsonRefs.map((column) => [column, remapRefs(values[column], idMaps)]));
      await model.update(patch, { where: { id }, transaction, silent: true });
    }

    // Liens vers les fiches dans les textes riches : nouvel univers et nouveaux ids
    const linkContext = { idMaps, sourceId: data.universe.id, targetRef: universeRef(universe) };
    for (const { model, id, values, richFields } of withRichTexts) {
      const patch = Object.fromEntries(richFields.map((f) => [f, remapRichLinks(values[f], linkContext)]));
      await model.update(patch, { where: { id }, transaction, silent: true });
    }
    if (universe.description?.includes('/univers/')) {
      await universe.update({ description: remapRichLinks(universe.description, linkContext) }, { transaction });
    }

    const now = new Date();
    for (const { table, refs, optionalRefs = {} } of JOIN_TABLES) {
      const rows = [];
      for (const row of data.joins?.[table] || []) {
        const values = { ...row };
        let valid = true;
        for (const [column, refKey] of Object.entries(refs)) {
          values[column] = idMaps[refKey].get(row[column]);
          if (values[column] === undefined) valid = false;
        }
        // Références facultatives : null si l'entité n'a pas été importée
        for (const [column, refKey] of Object.entries(optionalRefs)) {
          if (column in values) values[column] = values[column] == null ? null : idMaps[refKey]?.get(values[column]) ?? null;
        }
        if (!valid) continue;
        if ('createdAt' in values) values.createdAt = now;
        if ('updatedAt' in values) values.updatedAt = now;
        rows.push(values);
      }
      if (rows.length) await sequelize.getQueryInterface().bulkInsert(table, rows, { transaction });
    }

    for (const photo of data.photos || []) {
      const entityId = idMaps[PHOTO_ENTITY_TABLES[photo.entityType]]?.get(photo.entityId);
      const imagePath = entityId ? copyFile(photo.imagePath) : null;
      if (!imagePath) continue;
      await EntityPhoto.create({
        entityType: photo.entityType,
        entityId,
        imagePath,
        caption: photo.caption ?? null,
        order: photo.order ?? null,
      }, { transaction });
    }

    const links = [];
    for (const link of data.collectionLinks || []) {
      const collectionId = idMaps.collections.get(link.collectionId);
      const entityId = idMaps[COLLECTION_ENTITY_TABLES[link.entityType]]?.get(link.entityId);
      if (collectionId && entityId) links.push({ collectionId, entityType: link.entityType, entityId });
    }
    if (links.length) await EntityCollection.bulkCreate(links, { transaction, ignoreDuplicates: true });

    for (const row of data.metadata || []) {
      const entityId = idMaps[REF_ENTITY_TABLES[row.entityType]]?.get(row.entityId);
      const values = remapRefs(parseJson(row.data), idMaps);
      if (!entityId || !values) continue;
      await EntityMetadata.create({ entityType: row.entityType, entityId, universe_id: universe.id, data: values }, { transaction });
    }

    return universe;
  };

  // Transaction externe : l'appelant la gère (pas de relance possible ici)
  if (outerTransaction) {
    try {
      return await run(outerTransaction);
    } catch (error) {
      written.forEach(unlinkQuietly);
      throw error;
    }
  }

  // Un import (ou une duplication) à la fois, relancé si MySQL signale un interblocage avec une autre transaction
  return oneAtATime(async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await sequelize.transaction(run);
      } catch (error) {
        written.forEach(unlinkQuietly);
        if (!isDeadlock(error) || attempt >= MAX_ATTEMPTS) throw error;
        console.warn(`Import d'univers : interblocage MySQL, nouvelle tentative (${attempt + 1}/${MAX_ATTEMPTS})`);
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
        written = [];
        copyFile = makeFileCopier(readFile, written);
      }
    }
  });
};

// --- Robustesse des imports ---------------------------------------------------------

const MAX_ATTEMPTS = 3;

/** Interblocage ou attente de verrou dépassée (MySQL : « try restarting transaction »). */
const isDeadlock = (error) => {
  const code = error?.parent?.code || error?.original?.code || error?.code;
  return code === 'ER_LOCK_DEADLOCK' || code === 'ER_LOCK_WAIT_TIMEOUT';
};

/** File d'attente : les imports et duplications d'univers s'exécutent l'un après l'autre (même serveur). */
let queue = Promise.resolve();
const oneAtATime = (task) => {
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
};

/** Importe un ancien export JSON (images embarquées en data URL). */
const importFromExport = (data, options = {}) =>
  importUniverse(data, { ...options, readFile: (p) => fromDataUrl(data.files?.[p]) });

/** Duplique un univers existant (copie des images sur le disque). */
const duplicateUniverse = async (universeId, { name } = {}) => {
  const data = await collectUniverse(universeId);
  if (!data) return null;
  return importUniverse(data, { readFile: readUploadFromDisk, name: name || `${data.universe.name} (copie)` });
};

// ---------------------------------------------------------------------------
// Suppression
// ---------------------------------------------------------------------------

/** Supprime un univers, toutes ses entités, ses liaisons, ses photos et ses images. */
const deleteUniverse = async (universeId) => {
  const data = await collectUniverse(universeId);
  if (!data) return null;

  await sequelize.transaction(async (transaction) => {
    for (const photo of data.photos) {
      await EntityPhoto.destroy({ where: { id: photo.id }, transaction });
    }
    await EntityMetadata.destroy({ where: { universe_id: universeId }, transaction });
    if (data.collectionLinks.length) {
      await EntityCollection.destroy({ where: { collectionId: { [Op.in]: data.entities.collections.map((c) => c.id) } }, transaction });
    }
    for (const { table } of JOIN_TABLES) {
      // Les liaisons sont normalement supprimées en cascade ; on le fait explicitement par sécurité
      const rows = data.joins[table];
      if (!rows.length) continue;
      const { refs } = JOIN_TABLES.find((j) => j.table === table);
      const [filterColumn, filterTable] = Object.entries(refs)[0];
      const ids = data.entities[filterTable].map((r) => r.id);
      await sequelize.query(`DELETE FROM \`${table}\` WHERE \`${filterColumn}\` IN (:ids)`, {
        replacements: { ids }, transaction,
      });
    }
    for (const { model, selfRef } of [...ENTITY_TABLES].reverse()) {
      if (selfRef) await model.update({ [selfRef]: null }, { where: { universe_id: universeId }, transaction });
      await model.destroy({ where: { universe_id: universeId }, transaction });
    }
    await Univers.destroy({ where: { id: universeId }, transaction });
  });

  listFiles(data).forEach(deleteUpload);

  return Object.fromEntries(ENTITY_TABLES.map(({ key }) => [key, data.entities[key].length]));
};

// ---------------------------------------------------------------------------
// Statistiques (cartes de la page d'accueil)
// ---------------------------------------------------------------------------

const STATS_TABLES = ['characters', 'places', 'groups', 'species', 'creatures', 'stories', 'events'];

const countByUniverse = async () => {
  const stats = {};
  for (const key of STATS_TABLES) {
    const { model } = ENTITY_TABLES.find((t) => t.key === key);
    const rows = await model.findAll({
      attributes: ['universe_id', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
      where: { universe_id: { [Op.ne]: null } },
      group: ['universe_id'],
      raw: true,
    });
    for (const { universe_id: id, count } of rows) {
      stats[id] ??= {};
      stats[id][key] = Number(count);
    }
  }
  // Entités des types de mods : un compteur par type (clé « custom:<modId>.<typeKey> »)
  const custom = await CustomEntity.findAll({
    attributes: ['universe_id', 'modId', 'typeKey', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
    where: { universe_id: { [Op.ne]: null } },
    group: ['universe_id', 'modId', 'typeKey'],
    raw: true,
  });
  for (const { universe_id: id, modId, typeKey, count } of custom) {
    stats[id] ??= {};
    stats[id][`custom:${modId}.${typeKey}`] = Number(count);
  }
  return stats;
};

module.exports = {
  importFromExport,
  duplicateUniverse,
  deleteUniverse,
  deleteUpload,
  countByUniverse,
  // utilisés par l'archive ZIP (universeArchive.js), les tests et les scripts
  FORMAT,
  IMAGE_EXTENSIONS,
  MEDIA_EXTENSIONS,
  collectUniverse,
  listFiles,
  isLocalUpload,
  resolveUpload,
  importUniverse,
  readUploadFromDisk,
  remapRefs,
  remapRichLinks,
};
