/*
 * Place de messages datés parmi des messages existants, dans l'ordre de lecture COALESCE(sortKey, id)
 * (voir services/messages.js) : import Discord.
 *
 * L'ordre de lecture n'est pas toujours celui des dates. Deux sortes de messages sont « hors chronologie » :
 * - insérés à la main avant / après un autre : clé d'ordre (`sortKey`), mais datés du moment de leur écriture ;
 * - importés par un ancien import, ajoutés à la fin des fils (sans clé) alors qu'ils étaient plus anciens.
 * On les reconnaît en comparant leur date au moment de leur écriture (donné par leur id : le plus récent des messages
 * écrits à la suite avant eux). Ils sont écartés, et les autres servent de repères : un message écrit normalement
 * (sans clé, daté de son écriture) ou importé à sa place (clé, date d'origine plus ancienne que son écriture).
 * Parmi ces repères, on garde la plus longue suite déjà dans l'ordre des dates (prudence), et chaque message importé
 * va juste après le dernier repère plus ancien que lui (ou au début).
 */

// Écart toléré entre la date d'un message et le moment de son écriture
const WRITE_TOLERANCE = 60 * 1000;

const keyOf = (m) => Number(m.sortKey ?? m.id);
const time = (d) => new Date(d).getTime();

/** Index (dans `list`) de la plus longue suite de dates croissantes, dans l'ordre de `list`. */
function chronologicalRun(list) {
  const tails = []; // tails[k] : index de la fin de la meilleure suite de longueur k + 1
  const previous = new Array(list.length).fill(-1);
  list.forEach((m, i) => {
    const t = time(m.createdAt);
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (time(list[tails[mid]].createdAt) <= t) lo = mid + 1;
      else hi = mid;
    }
    previous[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const run = [];
  for (let i = tails.at(-1) ?? -1; i !== -1; i = previous[i]) run.push(i);
  return run.reverse();
}

/**
 * Clés d'ordre de `dates` (triées, croissantes) parmi `existing` ([{ id, sortKey, createdAt }] dans l'ordre de lecture) :
 * juste après le dernier repère (voir plus haut) plus ancien ou de même date, avant le message qui le suit ; les dates
 * d'un même intervalle s'y répartissent dans l'ordre. Plus récentes que tous les repères : null (à la fin, dans l'ordre
 * d'écriture).
 */
function keysByDate(existing, dates) {
  // Moment d'écriture approché : date la plus récente des messages écrits à la suite (sans clé) d'id plus petit
  const plain = existing.filter((m) => m.sortKey == null).sort((a, b) => a.id - b.id);
  const latest = [];
  plain.forEach((m, i) => latest.push(Math.max(time(m.createdAt), i ? latest[i - 1] : -Infinity)));
  const writtenAt = (id) => {
    let lo = 0;
    let hi = plain.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (plain[mid].id < id) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 ? latest[lo - 1] : -Infinity;
  };
  // Repères : datés de leur écriture et sans clé (écrits à la suite), ou plus anciens que leur écriture et avec clé (importés à leur place)
  const anchors = [];
  existing.forEach((m, i) => {
    const current = time(m.createdAt) >= writtenAt(m.id) - WRITE_TOLERANCE;
    if ((m.sortKey == null) === current) anchors.push(i);
  });
  const run = chronologicalRun(anchors.map((i) => existing[i])).map((k) => anchors[k]);

  // Position d'insertion de chaque date : index dans `existing` du message devant lequel elle va (croissant avec la date)
  let r = 0;
  const gaps = dates.map((d) => {
    const t = time(d);
    while (r < run.length && time(existing[run[r]].createdAt) <= t) r += 1;
    // Plus récent que tous les repères : à la fin (après d'éventuels messages hors chronologie)
    if (r === run.length && run.length) return existing.length;
    return r > 0 ? run[r - 1] + 1 : 0;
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

module.exports = { keysByDate, keyOf };
