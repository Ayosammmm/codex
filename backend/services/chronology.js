/*
 * Place de messages datés parmi des messages existants, dans l'ordre de lecture COALESCE(sortKey, id)
 * (voir services/messages.js) : import Discord, réparation des anciens imports (devtools, scripts/reorderThreadsByDate.js).
 *
 * L'ordre de lecture n'est pas toujours celui des dates : un message inséré à la main avant / après un autre garde la
 * date de son écriture. Pour ne pas être trompé par ces messages, un message daté `t` va juste après le dernier message
 * existant plus ancien que lui, c'est-à-dire avant le premier message à partir duquel TOUS les suivants sont plus récents
 * (minimum des dates des messages suivants).
 */

const sequelize = require('../config/database');

const keyOf = (m) => Number(m.sortKey ?? m.id);
const time = (d) => new Date(d).getTime();

/**
 * Clés d'ordre de `dates` (triées, croissantes) parmi `existing` ([{ id, sortKey, createdAt }] dans l'ordre de lecture) :
 * une clé entre les deux messages qui encadrent chaque date ; les dates d'un même intervalle s'y répartissent dans
 * l'ordre. Plus récentes que tout : null (à la fin, dans l'ordre d'écriture).
 */
function keysByDate(existing, dates) {
  // laterMin[i] : date la plus ancienne parmi existing[i…]
  const laterMin = new Array(existing.length + 1).fill(Infinity);
  for (let i = existing.length - 1; i >= 0; i -= 1) laterMin[i] = Math.min(time(existing[i].createdAt), laterMin[i + 1]);
  // Intervalle de chaque date : premier index dont tous les messages suivants sont plus récents (croissant avec la date)
  let gap = 0;
  const gaps = dates.map((d) => {
    const t = time(d);
    while (gap < existing.length && laterMin[gap] <= t) gap += 1;
    return gap;
  });
  const keys = new Array(dates.length).fill(null);
  for (let i = 0; i < dates.length;) {
    let j = i;
    while (j < dates.length && gaps[j] === gaps[i]) j += 1;
    const g = gaps[i];
    if (g < existing.length) {
      const hi = keyOf(existing[g]);
      const lo = g > 0 ? keyOf(existing[g - 1]) : hi - 1;
      for (let k = i; k < j; k += 1) keys[k] = lo + ((hi - lo) * (k - i + 1)) / (j - i + 1);
    }
    i = j;
  }
  return keys;
}

/**
 * Messages des fils d'un univers à replacer selon leur date (imports Discord faits avant que l'import ne respecte les
 * dates : ajoutés à la fin des fils, après des messages plus récents, ils faussaient le lieu actuel des personnages).
 * Parmi les messages « datés à leur place » (écrits à la suite, ou importés), on garde la plus longue suite déjà dans
 * l'ordre des dates et on replace les autres : le moins de messages possible bougent. Les messages insérés à la main
 * avant / après un autre (clé d'ordre, datés du moment de leur écriture) ne sont ni comptés ni déplacés.
 * Renvoie { total, changes: [{ id, placeId, createdAt, content, sortKey }] } (nouvelle clé d'ordre de chaque message).
 */
async function misplacedThreadMessages(universeId) {
  const [rows] = await sequelize.query(
    `SELECT id, placeId, sortKey, createdAt, content
       FROM rp_messages
      WHERE universe_id = :universeId AND offThread = 0 AND placeId IS NOT NULL
      ORDER BY COALESCE(sortKey, id) ASC, id ASC`,
    { replacements: { universeId } },
  );
  const rowTime = (r) => time(r.createdAt);
  // Insertions à la main : clé d'ordre, et datées du moment de leur écriture : pas plus anciennes que le plus récent des
  // messages écrits à la suite avant elles (par id, donc par moment d'écriture). Un message importé, lui, garde une date
  // d'origine plus ancienne que les messages déjà écrits à ce moment-là.
  const plain = rows.filter((r) => r.sortKey == null).sort((a, b) => a.id - b.id);
  const latestBefore = []; // latestBefore[i] : date la plus récente parmi plain[0…i]
  plain.forEach((r, i) => latestBefore.push(Math.max(rowTime(r), i ? latestBefore[i - 1] : -Infinity)));
  const writtenBy = (id) => {
    let lo = 0;
    let hi = plain.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (plain[mid].id < id) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? latestBefore[lo - 1] : -Infinity;
  };
  const manual = new Set(rows.filter((r) => r.sortKey != null && rowTime(r) >= writtenBy(r.id) - 60000).map((r) => r.id));
  const dated = rows.filter((r) => !manual.has(r.id));

  // Plus longue suite (dans l'ordre de lecture) de dates croissantes : elle reste ; les autres sont replacés
  const tails = []; // tails[k] : index (dans `dated`) de la fin de la meilleure suite de longueur k + 1
  const previous = new Array(dated.length).fill(-1);
  dated.forEach((r, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rowTime(dated[tails[mid]]) <= rowTime(r)) lo = mid + 1;
      else hi = mid;
    }
    previous[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const kept = new Set();
  for (let i = tails.at(-1) ?? -1; i !== -1; i = previous[i]) kept.add(dated[i].id);
  const misplaced = new Set(dated.filter((r) => !kept.has(r.id)).map((r) => r.id));

  const moving = rows.filter((r) => misplaced.has(r.id)).sort((a, b) => rowTime(a) - rowTime(b));
  const staying = rows.filter((r) => !misplaced.has(r.id));
  const keys = keysByDate(staying, moving.map((r) => r.createdAt));
  const changes = moving.map((r, i) => ({ id: r.id, placeId: r.placeId, createdAt: r.createdAt, content: r.content, sortKey: keys[i] }));
  return { total: rows.length, changes };
}

/** Applique les nouvelles clés d'ordre de `misplacedThreadMessages` (sans toucher à la date de modification). */
async function applyThreadOrder(changes) {
  await sequelize.transaction(async (transaction) => {
    for (const c of changes) {
      await sequelize.query('UPDATE rp_messages SET sortKey = :sortKey WHERE id = :id', { replacements: { id: c.id, sortKey: c.sortKey }, transaction });
    }
  });
}

module.exports = { keysByDate, keyOf, misplacedThreadMessages, applyThreadOrder };
