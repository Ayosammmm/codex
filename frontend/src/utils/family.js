/**
 * Familles : personnages portant le même nom de famille, et liens de parenté déduits des relations existantes
 * (le père d'un personnage a une épouse : c'est sa mère ; ses autres enfants sont ses frères et sœurs…).
 *
 * Les liens sont décrits du point de vue d'un personnage : « X est le parent de moi » → genre `parent`.
 */

import { relationNature } from '@/config/characters';

/** Genres de parenté : libellé (« X est … »), puis relation enregistrée (nature, et qui tient le premier rôle). */
export const KINSHIPS = [
  { key: 'parent', label: 'Parent', relationType: 'parent', lead: 'other' },
  { key: 'child', label: 'Enfant', relationType: 'parent', lead: 'self' },
  { key: 'sibling', label: 'Frère ou sœur', relationType: 'siblings' },
  { key: 'twin', label: 'Jumeau ou jumelle', relationType: 'twins' },
  { key: 'spouse', label: 'Conjoint (mariés)', relationType: 'married' },
  { key: 'grandparent', label: 'Grand-parent', relationType: 'grandparent', lead: 'other' },
  { key: 'grandchild', label: 'Petit-enfant', relationType: 'grandparent', lead: 'self' },
  { key: 'uncle', label: 'Oncle ou tante', relationType: 'uncle', lead: 'other' },
  { key: 'nephew', label: 'Neveu ou nièce', relationType: 'uncle', lead: 'self' },
  { key: 'cousin', label: 'Cousin ou cousine', relationType: 'cousins' },
  { key: 'in-law', label: 'Belle-famille', relationType: 'in-laws' },
  { key: 'distant', label: 'Famille éloignée', relationType: 'distant-family' },
];
export const kinship = (key) => KINSHIPS.find((k) => k.key === key);

// Natures à deux rôles : genre de l'autre personnage selon qu'il tient le premier rôle ou non
const ORIENTED = {
  parent: ['parent', 'child'],
  adoption: ['parent', 'child'],
  'step-parent': ['parent', 'child'],
  grandparent: ['grandparent', 'grandchild'],
  uncle: ['uncle', 'nephew'],
};
const SYMMETRIC = { siblings: 'sibling', twins: 'twin', cousins: 'cousin', married: 'spouse', couple: 'spouse', 'in-laws': 'in-law', 'distant-family': 'distant' };

/**
 * Genre de parenté de l'autre personnage, d'après une relation : `relationType` et `otherLeads` (l'autre tient-il
 * le premier rôle ? null : on ne sait pas). null si ce n'est pas un lien de parenté reconnu.
 */
export function kinshipOf(relationType, otherLeads) {
  const key = relationNature(relationType)?.key;
  if (SYMMETRIC[key]) return SYMMETRIC[key];
  if (ORIENTED[key] && otherLeads != null) return ORIENTED[key][otherLeads ? 0 : 1];
  return null;
}

/**
 * Déductions : (genre de X pour moi, genre de Y pour X) → genre de Y pour moi.
 * Seulement les cas sans ambiguïté (le parent d'un grand-parent peut être un arrière-grand-parent ou…).
 */
const RULES = {
  parent: { spouse: 'parent', child: 'sibling', parent: 'grandparent', sibling: 'uncle', twin: 'uncle' },
  sibling: { parent: 'parent', sibling: 'sibling', twin: 'sibling', child: 'nephew', grandparent: 'grandparent' },
  twin: { parent: 'parent', sibling: 'sibling', twin: 'sibling', child: 'nephew', grandparent: 'grandparent' },
  child: { child: 'grandchild', sibling: 'child', twin: 'child' },
  spouse: { child: 'child' },
  uncle: { child: 'cousin' },
  grandchild: {},
  grandparent: {},
};

/** Clés d'un nom de famille (« Misato / Oikawa » : deux noms), sans accents ni majuscules. */
export const familyNameKeys = (name) =>
  (name || '')
    .split('/')
    .map((part) => part.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase())
    .filter(Boolean);

/** Personnages (hors `selfId`) qui partagent un nom de famille avec `name`. */
export function sameFamilyName(name, characters, selfId = null) {
  const keys = new Set(familyNameKeys(name));
  if (!keys.size) return [];
  return characters.filter((c) => c.id !== selfId && familyNameKeys(c.name).some((k) => keys.has(k)));
}

/**
 * Nom de famille d'un ensemble de personnages : celui porté par le plus grand nombre (au moins deux), tel qu'écrit.
 */
export function commonFamilyName(members) {
  const counts = new Map(); // clé → { count, label }
  for (const c of members) {
    const parts = (c?.name || '').split('/').map((p) => p.trim()).filter(Boolean);
    for (const label of parts) {
      const [key] = familyNameKeys(label);
      if (!key) continue;
      const entry = counts.get(key) || { count: 0, label };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return best && best.count >= 2 ? best.label : null;
}

/** Liens de parenté entre les personnages de l'univers : Map(id → Map(autre → genre de l'autre pour id)). */
export function kinshipGraph(characters) {
  const graph = new Map(characters.map((c) => [c.id, new Map()]));
  for (const c of characters) {
    for (const r of c.relatedCharacters || []) {
      const link = r.CharacterRelation || {};
      const leadId = link.lead_id ?? null;
      const kind = kinshipOf(link.relation_type, leadId == null ? null : leadId === r.id);
      if (kind && graph.has(r.id)) graph.get(c.id).set(r.id, kind);
    }
  }
  return graph;
}

/**
 * Genres déduits pour les autres personnages, à partir des liens choisis (`chosen` : Map(id → genre)) et des liens
 * déjà enregistrés entre les autres personnages (`graph`, voir kinshipGraph). De proche en proche : un frère déduit
 * apporte à son tour ses enfants (neveux). Renvoie Map(id → { kind, via }) ; `via` : personnage dont on l'a déduit.
 * `exclude` : personnages à ne pas proposer (le personnage lui-même, ceux déjà liés).
 */
export function inferKinships(chosen, graph, exclude = new Set()) {
  const known = new Map([...chosen].filter(([, kind]) => kind));
  const inferred = new Map();
  let queue = [...known];
  for (let round = 0; round < 6 && queue.length; round++) {
    const next = [];
    for (const [x, kindX] of queue) {
      for (const [y, kindY] of graph.get(x) || []) {
        const kind = RULES[kindX]?.[kindY];
        if (!kind || exclude.has(y) || known.has(y) || chosen.has(y)) continue;
        known.set(y, kind);
        inferred.set(y, { kind, via: x });
        next.push([y, kind]);
      }
    }
    queue = next;
  }
  return inferred;
}

/** Ligne de relation du formulaire (voir useCharacterForm) pour un genre de parenté. */
export function kinshipRelation(characterId, kind, key) {
  const k = kinship(kind);
  const nature = relationNature(k.relationType);
  return { key, characterId, relationType: k.relationType, category: nature.category, lead: k.lead || null, tone: null, evolving: false };
}
