/*
 * Place de messages datés parmi des messages existants, dans l'ordre de lecture COALESCE(sortKey, id)
 * (voir services/messages.js) : import Discord.
 *
 * L'ordre de lecture n'est pas toujours celui des dates : un message inséré à la main avant / après un autre garde la
 * date de son écriture. Pour ne pas être trompé par ces messages, un message daté `t` va juste après le dernier message
 * existant plus ancien que lui, c'est-à-dire avant le premier message à partir duquel TOUS les suivants sont plus récents
 * (minimum des dates des messages suivants).
 */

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

module.exports = { keysByDate, keyOf };
