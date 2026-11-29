/**
 * Présence des personnages sur les cartes (module Roleplay, voir useCharacterPositions).
 * Un repère de carte représente une zone : on y compte les personnages présents dans le lieu et dans tous ses sous-lieux.
 */

/**
 * `within(placeId)` → personnages présents dans ce lieu ou l'un de ses descendants (sans doublon).
 * `presentOf(place)` : personnages présents directement dans un lieu.
 */
export function presenceWithin(places, presentOf) {
  const children = new Map();
  for (const p of places) {
    if (!children.has(p.parentId)) children.set(p.parentId, []);
    children.get(p.parentId).push(p);
  }
  const byId = new Map(places.map((p) => [p.id, p]));
  const cache = new Map();
  const within = (id, seen = new Set()) => {
    if (cache.has(id)) return cache.get(id);
    if (seen.has(id)) return []; // hiérarchie cyclique (ne devrait pas arriver)
    seen.add(id);
    const found = new Map();
    const place = byId.get(id);
    for (const c of place ? presentOf(place) : []) found.set(c.id, c);
    for (const child of children.get(id) || []) for (const c of within(child.id, seen)) found.set(c.id, c);
    const result = [...found.values()];
    cache.set(id, result);
    return result;
  };
  return within;
}

/** Repères de carte (mapPins) avec leurs personnages présents (`characters`). */
export const withPresence = (pins, within) => pins.map((pin) => ({ ...pin, characters: within(pin.id) }));
