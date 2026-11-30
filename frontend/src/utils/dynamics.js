/**
 * Détection des dynamiques de groupe à partir des relations entre personnages
 * (notes Obsidian « Relations » : trios, quatuors, conflits, triangles amoureux…).
 *
 * Chaque relation devient un lien entre deux personnages, avec un signe :
 *   + : ton positif, ou à défaut archétype amical, amoureux ou familial
 *   − : ton négatif, ou à défaut archétype rivalité ou inimitié
 *   0 : neutre ou inconnu (le lien ne compte pas)
 * Les trios suivent la théorie de l'équilibre structural (+ + + soudé, + + − instable, + − − ennemi commun,
 * − − − conflit). Une même situation ne donne qu'une dynamique, quel que soit le nombre de personnages :
 * - bandes (4+ personnages tous liés positivement) qui se recouvrent : une seule bande, « soudée (ou presque) »
 *   si des membres s'opposent ;
 * - ami des deux camps : une par paire d'ennemis, avec tous leurs amis communs ;
 * - ennemi commun : une par ennemi, avec tous les alliés qui s'opposent à lui ;
 * - conflit : les personnages qui s'opposent tous entre eux (3 ou plus) ;
 * - triangle amoureux : un par personnage pivot, avec tous ses partenaires ;
 * - disciples rivaux : un par mentor, avec tous ses disciples en conflit ;
 * - conflit dans un groupe : un par groupe (membres actuels), sans les tensions d'un mouton noir ;
 * - lignée, transfuge, agent double, hiérarchie contestée, réunion explosive : voir DYNAMIC_TYPES ;
 * - amour contrarié, amours en cascade, relation toxique, famille, querelle de famille, rassembleur, paria, mouton noir :
 *   voir DYNAMIC_TYPES.
 * Une dynamique déjà montrée par une bande « soudée (ou presque) » (mêmes personnages) n'est pas répétée.
 */

import { relationNature } from '@/config/characters';
import { activeMembers, commandsTransitively, formerMembers, groupRoles, memberRole, roleName } from '@/config/groups';

export const DYNAMIC_TYPES = [
  { key: 'triangle', label: 'Triangle amoureux', color: '#ec4899',
    description: 'Un personnage lié sentimentalement à deux autres, qui ne le sont pas entre eux (les ex ne comptent pas).' },
  { key: 'forbidden-love', label: 'Amour à la Romeo & Juliette', color: '#e11d48',
    description: 'Deux personnages qui s’aiment, alors que la famille de l’un s’oppose à l’autre (ou que leurs familles s’opposent).' },
  { key: 'love-chain', label: 'Amours en cascade', color: '#f472b6',
    description: 'Des amours à sens unique en chaîne : l’un aime l’autre, qui en aime un troisième…' },
  { key: 'toxic', label: 'Relation toxique', color: '#9f1239',
    description: 'Un lien amoureux au ton négatif, ou une relation d’emprise.' },
  { key: 'band', label: 'Bande soudée', color: '#16a34a',
    description: 'Au moins quatre personnages tous liés positivement les uns aux autres.' },
  { key: 'split-band', label: 'Bande soudée (ou presque)', color: '#ca8a04',
    description: 'Une bande liée positivement, à une ou quelques tensions près entre certains de ses membres.' },
  { key: 'trio', label: 'Trio soudé', color: '#22c55e',
    description: 'Trois personnages tous liés positivement.' },
  { key: 'lineage', label: 'Lignée', color: '#6d28d9', description: 'Au moins trois générations reliées par des liens de filiation (parent, parent adoptif, beau-parent, grand-parent).' },
  { key: 'family', label: 'Famille', color: '#7c3aed',
    description: 'Au moins trois personnages reliés par des liens familiaux (ses éventuelles tensions sont aussi montrées en querelle de famille).' },
  { key: 'hub', label: 'Rassembleur', color: '#0d9488',
    description: 'Un personnage lié positivement (hors famille) à au moins cinq autres, qui ne forment pas déjà une même bande : il fait le lien.' },
  { key: 'torn', label: 'Ami des deux camps', color: '#f59e0b',
    description: 'Un ou plusieurs personnages qui tiennent à deux autres, lesquels s’opposent : une situation instable.' },
  { key: 'common-enemy', label: 'Ennemi commun', color: '#8b5cf6',
    description: 'Des alliés qui s’opposent tous au même personnage.' },
  { key: 'conflict', label: 'Conflit', color: '#dc2626',
    description: 'Au moins trois personnages qui s’opposent tous entre eux.' },
  { key: 'family-feud', label: 'Querelle de famille', color: '#a855f7',
    description: 'Une famille (personnages liés par des liens familiaux) dont des membres s’opposent.' },
  { key: 'disciples', label: 'Disciples rivaux', color: '#3b82f6',
    description: 'Des personnages liés hiérarchiquement au même mentor ou supérieur, et en opposition entre eux.' },
  { key: 'challenged', label: 'Hiérarchie tendue', color: '#1d4ed8', description: 'Dans un groupe, un membre qui s’oppose à un membre de rang supérieur dans l’organigramme.' },
  { key: 'double-agent', label: 'Agent double', color: '#0f766e', description: 'Un personnage membre actuel de deux groupes en conflit (des membres de l’un s’opposent à des membres de l’autre).' },
  { key: 'defector', label: 'Transfuge', color: '#c2410c', description: 'Un ancien membre d’un groupe, devenu membre d’un autre groupe en conflit avec le premier.' },
  { key: 'black-sheep', label: 'Mouton noir', color: '#57534e',
    description: 'Un membre d’un groupe qui s’oppose à plusieurs autres membres actuels.' },
  { key: 'divided', label: 'Conflit dans un groupe', color: '#b45309',
    description: 'Des membres actuels d’un même groupe qui s’opposent.' },
  { key: 'explosive', label: 'Réunion explosive', color: '#ea580c', description: 'Des personnages qui s’opposent, présents en ce moment dans le même lieu (module Roleplay : lieu de leur dernier message).' },
  { key: 'outcast', label: 'Paria', color: '#6b7280',
    description: 'Un personnage dont toutes les relations (au moins trois) sont négatives.' },
];
export const dynamicType = (key) => DYNAMIC_TYPES.find((t) => t.key === key);

const POSITIVE = new Set(['amicale', 'amoureuse', 'familiale']);
const NEGATIVE = new Set(['rivalite', 'inimitie']);
const ROMANTIC_NATURE = /couple|amour|amant|fianc|mari|épou|epou/i;
/** Natures amoureuses qui ne comptent pas dans les triangles : un ex n'est plus amoureux. */
const PAST_ROMANCE = new Set(['ex']);
const PAST_NATURE = /^\s*ex\b/i;

/** Archétype d'une relation : celui de sa nature, sinon celui enregistré. */
const categoryOf = (link) => relationNature(link.relation_type)?.category || link.category;

/** Signe d'une relation : +1, -1 ou 0. */
export function relationSign(link) {
  if (link.tone > 0) return 1;
  if (link.tone < 0) return -1;
  if (link.tone === 0) return 0;
  if (POSITIVE.has(categoryOf(link))) return 1;
  if (NEGATIVE.has(categoryOf(link))) return -1;
  return 0;
}

/** Lien amoureux actuel (un ex n'est pas compté : s'il est encore amoureux, la relation le dit). */
const isRomantic = (link) => {
  const nature = relationNature(link.relation_type);
  if (PAST_ROMANCE.has(nature?.key) || PAST_NATURE.test(link.relation_type || '')) return false;
  return categoryOf(link) === 'amoureuse' || (!categoryOf(link) && ROMANTIC_NATURE.test(link.relation_type || ''));
};
const isHierarchical = (link) => categoryOf(link) === 'hierarchique';
const isFamilial = (link) => categoryOf(link) === 'familiale';
/** Amour à sens unique orienté : `lead_id` (l'amoureux) → l'autre. */
const isUnrequited = (link) => relationNature(link.relation_type)?.key === 'unrequited' && link.lead_id != null;
/** Relation toxique : amour au ton négatif, ou emprise. */
const isToxic = (link) => relationNature(link.relation_type)?.key === 'hold' || (isRomantic(link) && link.sign < 0);

// Seuils : rassembleur (liens positifs), paria (relations, toutes négatives), mouton noir (membres opposés)
const HUB_MIN = 5;
const FAMILY_MIN = 3;
const LINEAGE_MIN = 3; // générations
const MAX_TENSIONS = 4; // tensions montrées sur la carte d'un transfuge ou d'un agent double

// Filiation : nature → écart de générations (le premier rôle, `lead_id`, est l'aîné)
const DESCENT = { parent: 1, adoption: 1, 'step-parent': 1, grandparent: 2 };
const OUTCAST_MIN = 3;
const BLACK_SHEEP_MIN = 2;
/** `id` est-il au-dessus dans ce lien hiérarchique (Mentor, Supérieur…) ? Rôles non précisés : on l'admet. */
const isAbove = (link, id) => link.lead_id == null || !relationNature(link.relation_type)?.roles || link.lead_id === id;

const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** Graphe des relations : Map(id → Map(voisin → lien)). Une seule relation par paire. */
export function buildRelationGraph(characters) {
  const graph = new Map(characters.map((c) => [c.id, new Map()]));
  for (const c of characters) {
    for (const r of c.relatedCharacters || []) {
      if (!graph.has(r.id) || r.id === c.id || graph.get(c.id).has(r.id)) continue;
      const link = { ...(r.CharacterRelation || {}) };
      link.sign = relationSign(link);
      graph.get(c.id).set(r.id, link);
      graph.get(r.id).set(c.id, link);
    }
  }
  return graph;
}

/** Cliques maximales (Bron–Kerbosch avec pivot) du graphe des liens de signe `sign`, de taille ≥ min. */
function cliquesOf(graph, sign, min) {
  const neighbors = (v) => new Set([...graph.get(v)].filter(([, l]) => l.sign === sign).map(([id]) => id));
  const N = new Map([...graph.keys()].map((v) => [v, neighbors(v)]));
  const cliques = [];
  const expand = (R, P, X) => {
    if (!P.size && !X.size) {
      if (R.length >= min) cliques.push(R);
      return;
    }
    const pivot = [...P, ...X].reduce((best, u) => (N.get(u).size > (N.get(best)?.size ?? -1) ? u : best), null);
    for (const v of [...P].filter((v) => !N.get(pivot).has(v))) {
      expand([...R, v], new Set([...P].filter((u) => N.get(v).has(u))), new Set([...X].filter((u) => N.get(v).has(u))));
      P.delete(v);
      X.add(v);
    }
  };
  expand([], new Set([...N.keys()].filter((v) => N.get(v).size)), new Set());
  return cliques;
}

/** Fusionne les ensembles qui partagent au moins `overlap` éléments (de proche en proche). */
function mergeOverlapping(sets, overlap) {
  const groups = sets.map((s) => new Set(s));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < groups.length && !merged; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        if ([...groups[j]].filter((x) => groups[i].has(x)).length >= overlap) {
          for (const x of groups[j]) groups[i].add(x);
          groups.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  return groups.map((g) => [...g]);
}

/**
 * Détecte les dynamiques. `groups` (facultatif) : groupes avec leurs membres (characters[].id).
 * Renvoie [{ key, type, members: [ids], focus?: id, pair?: [id, id], links: [{ a, b, link }] }] :
 * `focus` : personnage pivot ; `pair` : deux personnages placés en bas de la carte (opposants, ou amoureux contrariés) ;
 * `loves` : [amoureux, aimé] (amours en cascade) ; `group` / `groups` : groupe(s) concerné(s) ; `place` : lieu ;
 * `generations` : Map(personnage → génération, 0 = la plus ancienne), `descent` : [aîné, descendant, écart],
 *   `couples` : [a, b] (lignée) ; `tensions` : [[a, b]] entre deux groupes ;
 * `challenges` : [{ chief, rebel, chiefRole, rebelRole }] (hiérarchie contestée).
 * `positions` (facultatif, voir useCharacterPositions) et `places` : pour les réunions explosives.
 */
export function detectDynamics(characters, groups = [], { positions = null, places = [] } = {}) {
  const graph = buildRelationGraph(characters);
  const link = (a, b) => graph.get(a)?.get(b);
  const sign = (a, b) => link(a, b)?.sign ?? 0;
  const linksOf = (ids) => {
    const out = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (link(ids[i], ids[j])) out.push({ a: ids[i], b: ids[j], link: link(ids[i], ids[j]) });
    return out;
  };
  const byId = (a, b) => a - b;
  const found = [];
  const add = (type, members, extra = {}) => {
    const sorted = [...new Set(members)].sort(byId);
    found.push({ key: `${type}:${extra.focus ?? ''}:${sorted.join('-')}`, type, members: sorted, links: linksOf(sorted), ...extra });
  };
  const ids = [...graph.keys()].sort(byId);

  // --- Bandes : cliques positives de 4+, fusionnées quand elles partagent au moins 3 membres.
  // Une bande fusionnée dont des membres s'opposent est « soudée (ou presque) » (split-band).
  const bands = mergeOverlapping(cliquesOf(graph, 1, 4), 3);
  const splitBands = [];
  for (const members of bands) {
    const tension = linksOf(members).find((l) => l.link.sign < 0);
    // Bande soudée (ou presque) : les deux premiers à s'opposer sont placés en bas de la carte (`pair`)
    add(tension ? 'split-band' : 'band', members, tension ? { pair: [tension.a, tension.b] } : {});
    if (tension) splitBands.push(new Set(members));
  }
  const inBand = (members) => bands.some((b) => members.every((id) => b.includes(id)));
  const inSplitBand = (members) => splitBands.some((b) => members.every((id) => b.has(id)));

  // --- Trios soudés : triangles positifs hors des bandes
  for (const trio of cliquesOf(graph, 1, 3).filter((c) => c.length === 3)) if (!inBand(trio)) add('trio', trio);

  // --- Conflits : personnages qui s'opposent tous entre eux (3 ou plus)
  for (const members of cliquesOf(graph, -1, 3)) add('conflict', members);

  // --- Triangles déséquilibrés, regroupés : ami des deux camps (par paire d'ennemis), ennemi commun (par ennemi)
  const torn = new Map(); // « y-z » → { pair, friends }
  const enemies = new Map(); // ennemi → alliés
  for (const a of ids) {
    for (const b of [...graph.get(a).keys()].filter((x) => x > a)) {
      for (const c of [...graph.get(b).keys()].filter((x) => x > b && graph.get(a).has(x))) {
        const trio = [a, b, c];
        const signs = [sign(a, b), sign(b, c), sign(a, c)];
        if (signs.includes(0)) continue;
        const negatives = signs.filter((s) => s < 0).length;
        if (negatives === 0 || negatives === 3) continue;
        // Pivot : celui dont les deux liens ont le même signe
        const pivot = trio.find((x) => {
          const [y, z] = trio.filter((v) => v !== x);
          return sign(x, y) === sign(x, z);
        });
        const [y, z] = trio.filter((v) => v !== pivot);
        if (negatives === 1) {
          const key = pairKey(y, z);
          if (!torn.has(key)) torn.set(key, { pair: [Math.min(y, z), Math.max(y, z)], friends: new Set() });
          torn.get(key).friends.add(pivot);
        } else {
          if (!enemies.has(pivot)) enemies.set(pivot, new Set());
          enemies.get(pivot).add(y).add(z);
        }
      }
    }
  }
  for (const { pair, friends } of torn.values()) {
    const members = [...pair, ...friends];
    if (inSplitBand(members)) continue; // déjà montré par la bande soudée (ou presque)
    add('torn', members, { pair, focus: friends.size === 1 ? [...friends][0] : undefined });
  }
  for (const [enemy, allies] of enemies) {
    const members = [enemy, ...allies];
    if (!inSplitBand(members)) add('common-enemy', members, { focus: enemy });
  }

  // --- Triangles amoureux (un par pivot, avec tous ses partenaires) et disciples rivaux (un par mentor)
  for (const x of ids) {
    const romantic = [...graph.get(x)].filter(([, l]) => isRomantic(l)).map(([id]) => id);
    const unpaired = romantic.filter((a) => romantic.some((b) => b !== a && !(link(a, b) && isRomantic(link(a, b)))));
    // Que des amours à sens unique : déjà montrés par les amours en cascade
    const onlyUnrequited = unpaired.every((a) => isUnrequited(link(x, a)));
    if (unpaired.length >= 2 && !onlyUnrequited) add('triangle', [x, ...unpaired], { focus: x });

    const below = [...graph.get(x)].filter(([, l]) => isHierarchical(l) && isAbove(l, x)).map(([id]) => id);
    const rivals = below.filter((a) => below.some((b) => b !== a && sign(a, b) < 0));
    if (rivals.length >= 2) add('disciples', [x, ...rivals], { focus: x });
  }

  // --- Amour contrarié : un couple, et la famille de l'un s'oppose à l'autre (ou les familles s'opposent)
  const familyOf = (x) => [...graph.get(x)].filter(([, l]) => isFamilial(l)).map(([id]) => id);
  for (const a of ids) {
    for (const [b, l] of graph.get(a)) {
      if (b < a || !isRomantic(l) || l.sign <= 0) continue;
      const [fa, fb] = [familyOf(a).filter((id) => id !== b), familyOf(b).filter((id) => id !== a)];
      const opposed = new Set([...fa.filter((f) => sign(f, b) < 0), ...fb.filter((f) => sign(f, a) < 0)]);
      for (const x of fa) for (const y of fb) if (sign(x, y) < 0) opposed.add(x).add(y);
      if (opposed.size) add('forbidden-love', [a, b, ...opposed], { pair: [a, b] });
    }
  }

  // --- Amours en cascade : chaînes d'amours à sens unique (au moins deux à la suite), une par chaîne
  const loves = new Map(); // amoureux → aimés
  for (const a of ids) for (const [b, l] of graph.get(a)) if (b > a && isUnrequited(l)) {
    const [from, to] = l.lead_id === a ? [a, b] : [b, a];
    if (!loves.has(from)) loves.set(from, new Set());
    loves.get(from).add(to);
  }
  const lovers = new Set([...loves.values()].flatMap((set) => [...set]).filter((id) => loves.has(id))); // aimés qui aiment à leur tour
  if (lovers.size) {
    const chains = mergeOverlapping([...loves].flatMap(([from, tos]) => [...tos].map((to) => [from, to])), 1);
    for (const members of chains) {
      if (!members.some((id) => lovers.has(id))) continue;
      const arrows = [...loves].filter(([from]) => members.includes(from)).flatMap(([from, tos]) => [...tos].map((to) => [from, to]));
      add('love-chain', members, { loves: arrows });
    }
  }

  // --- Relations toxiques : une par paire
  for (const a of ids) for (const [b, l] of graph.get(a)) if (b > a && isToxic(l)) add('toxic', [a, b]);

  // --- Querelles de famille : familles (composantes des liens familiaux) où des membres s'opposent
  // --- Familles (composantes des liens familiaux) : toujours montrées (3 membres ou plus), et leur querelle en plus
  // s'il y a une tension
  const families = mergeOverlapping(ids.flatMap((a) => familyOf(a).filter((b) => b > a).map((b) => [a, b])), 1);
  for (const family of families) {
    if (family.length >= FAMILY_MIN) add('family', family);
    const tension = linksOf(family).find((l) => l.link.sign < 0);
    if (tension) add('family-feud', family, { pair: [tension.a, tension.b] });
  }

  // --- Lignées : générations calculées à partir des liens de filiation orientés (aîné → descendant)
  const descent = []; // [aîné, descendant, écart]
  for (const a of ids) for (const [b, l] of graph.get(a)) {
    const gap = DESCENT[relationNature(l.relation_type)?.key];
    if (b > a && gap && l.lead_id != null) descent.push(l.lead_id === a ? [a, b, gap] : [b, a, gap]);
  }
  // Conjoints (lien amoureux actuel et positif) : même génération
  const spouses = (x) => [...graph.get(x)].filter(([, l]) => isRomantic(l) && l.sign > 0).map(([y]) => y);
  for (const members of mergeOverlapping(descent.map(([x, y]) => [x, y]), 1)) {
    // Générations : parcours depuis le personnage le plus relié, dans les deux sens (un enfant est un cran sous son
    // parent, un parent un cran au-dessus de son enfant, un conjoint au même niveau). Ainsi un parent sans ascendant
    // connu (ex. le conjoint qui rejoint la famille) se place à la génération de ses enfants moins un, pas en haut.
    const inLineage = new Set(members);
    const steps = new Map(members.map((id) => [id, []])); // personnage → [[voisin, écart]]
    for (const [x, y, gap] of descent) {
      if (!inLineage.has(x)) continue;
      steps.get(x).push([y, gap]);
      steps.get(y).push([x, -gap]);
    }
    for (const x of members) for (const y of spouses(x)) if (inLineage.has(y)) steps.get(x).push([y, 0]);
    const startAt = [...members].sort((a, b) => steps.get(b).length - steps.get(a).length || a - b)[0];
    const gen = new Map([[startAt, 0]]);
    const todo = [startAt];
    while (todo.length) {
      const x = todo.shift();
      for (const [y, gap] of steps.get(x)) {
        if (gen.has(y)) continue; // données contradictoires : la première génération trouvée l'emporte
        gen.set(y, gen.get(x) + gap);
        todo.push(y);
      }
    }
    // Conjoints extérieurs à la lignée (sans lien de filiation) : à côté de leur partenaire
    for (const x of members) for (const y of spouses(x)) if (!gen.has(y)) gen.set(y, gen.get(x));
    const min = Math.min(...gen.values());
    const span = Math.max(...gen.values()) - min + 1;
    if (span < LINEAGE_MIN) continue;
    const generations = new Map([...gen].map(([id, g]) => [id, g - min]));
    const couples = [...gen.keys()].flatMap((x) => spouses(x).filter((y) => y > x && generations.get(y) === generations.get(x)).map((y) => [x, y]));
    add('lineage', [...gen.keys()], { generations, span, descent: descent.filter(([x]) => gen.has(x)), couples });
  }

  // --- Rassembleurs : beaucoup de liens positifs hors famille, vers des personnages qui ne forment pas déjà une seule bande
  for (const x of ids) {
    const friends = [...graph.get(x)].filter(([, l]) => l.sign > 0 && !isFamilial(l)).map(([id]) => id);
    if (friends.length >= HUB_MIN && !inBand([x, ...friends])) add('hub', [x, ...friends], { focus: x });
  }

  // --- Parias : toutes les relations négatives
  for (const x of ids) {
    const links = [...graph.get(x)];
    if (links.length >= OUTCAST_MIN && links.every(([, l]) => l.sign < 0)) add('outcast', [x, ...links.map(([id]) => id)], { focus: x });
  }

  // --- Groupes en conflit : des membres actuels de l'un s'opposent à des membres actuels de l'autre
  // (sauf les personnages membres des deux : un agent double ne met pas à lui seul les groupes en conflit)
  const current = new Map(groups.map((g) => [g.id, new Set(activeMembers(g).map((c) => c.id).filter((id) => graph.has(id)))]));
  const groupTensions = (g1, g2) => {
    const [m1, m2] = [current.get(g1.id), current.get(g2.id)];
    const out = [];
    for (const a of m1) for (const b of m2) if (a !== b && !m2.has(a) && !m1.has(b) && sign(a, b) < 0) out.push([a, b]);
    return out;
  };
  const tensionMembers = (tensions) => tensions.slice(0, MAX_TENSIONS).flat();
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const [g1, g2] = [groups[i], groups[j]];
      const tensions = groupTensions(g1, g2);
      if (!tensions.length) continue;
      // Agents doubles : membres actuels des deux
      for (const x of current.get(g1.id)) {
        if (current.get(g2.id).has(x)) add('double-agent', [x, ...tensionMembers(tensions)], { focus: x, groups: [g1, g2], tensions });
      }
    }
  }
  // Transfuges : ancien membre d'un groupe, membre actuel d'un groupe en conflit avec lui
  for (const from of groups) {
    for (const x of formerMembers(from).map((c) => c.id).filter((id) => graph.has(id))) {
      for (const to of groups) {
        if (to.id === from.id || !current.get(to.id).has(x)) continue;
        const tensions = groupTensions(from, to);
        if (tensions.length) add('defector', [x, ...tensionMembers(tensions)], { focus: x, groups: [from, to], tensions });
      }
    }
  }

  // --- Dans chaque groupe : hiérarchie contestée (un membre opposé à un supérieur), moutons noirs (un membre opposé à
  // plusieurs autres), puis conflits restants. Membres actuels seulement : un ancien membre ne divise plus le groupe.
  for (const g of groups) {
    const members = activeMembers(g).map((c) => c.id).filter((id) => graph.has(id));
    let hostile = linksOf(members).filter((l) => l.link.sign < 0);
    const roles = groupRoles(g);
    const roleOf = new Map(activeMembers(g).map((c) => [c.id, memberRole(c, roles)]));
    const above = (x, y) => commandsTransitively(roles, roleOf.get(x), roleOf.get(y));
    const challenges = hostile.filter((l) => above(l.a, l.b) || above(l.b, l.a)).map((l) => (above(l.a, l.b) ? [l.a, l.b] : [l.b, l.a]));
    if (challenges.length) {
      add('challenged', challenges.flat(), {
        group: g,
        // Un seul supérieur contesté : mis en valeur (pivot)
        focus: new Set(challenges.map(([chief]) => chief)).size === 1 ? challenges[0][0] : undefined,
        challenges: challenges.map(([chief, rebel]) => ({ chief, rebel, chiefRole: roleName(roles, roleOf.get(chief)), rebelRole: roleName(roles, roleOf.get(rebel)) })),
      });
      hostile = hostile.filter((l) => !(above(l.a, l.b) || above(l.b, l.a))); // montrées par la hiérarchie contestée
    }
    for (const m of members) {
      const opposed = hostile.filter((l) => l.a === m || l.b === m).map((l) => (l.a === m ? l.b : l.a));
      if (opposed.length < BLACK_SHEEP_MIN) continue;
      add('black-sheep', [m, ...opposed], { focus: m, group: g });
      hostile = hostile.filter((l) => l.a !== m && l.b !== m); // ces tensions sont montrées par le mouton noir
    }
    if (hostile.length) {
      const involved = [...new Set(hostile.flatMap((l) => [l.a, l.b]))].sort(byId);
      found.push({ key: `divided:${g.id}`, type: 'divided', members: involved, group: g, links: hostile });
    }
  }

  // --- Réunions explosives : ennemis présents dans le même lieu (positions du roleplay), une par lieu
  if (positions) {
    for (const [placeId, rows] of positions.byPlace) {
      const here = rows.map((r) => r.characterId).filter((id) => graph.has(id));
      const hostile = linksOf(here).filter((l) => l.link.sign < 0);
      if (!hostile.length) continue;
      const place = places.find((p) => p.id === placeId) || { id: placeId, name: 'Lieu inconnu' };
      add('explosive', hostile.flatMap((l) => [l.a, l.b]), { place });
    }
  }

  // Ennemi commun déjà montré par un mouton noir (même personnage, mêmes opposants) : pas de doublon
  // Paria déjà montré par un conflit ou un ennemi commun (tous ses opposants y sont) : idem
  const covers = (types, d, sameFocus) =>
    found.some((o) => o !== d && types.includes(o.type) && (!sameFocus || o.focus === d.focus) && d.members.every((id) => o.members.includes(id)));
  const shown = found.filter((d) => {
    if (d.type === 'common-enemy') return !covers(['black-sheep'], d, true);
    if (d.type === 'outcast') return !covers(['conflict', 'common-enemy', 'black-sheep'], d, false);
    // Famille tout entière dans une lignée : la lignée la montre déjà, par générations
    if (d.type === 'family') return !covers(['lineage'], d, false);
    // Trio ou bande tout entier dans une même famille : la famille le montre déjà
    if (d.type === 'trio' || d.type === 'band') return !covers(['family'], d, false);
    return true;
  });

  const order = DYNAMIC_TYPES.map((t) => t.key);
  return shown.sort((x, y) => order.indexOf(x.type) - order.indexOf(y.type) || y.members.length - x.members.length);
}

export { pairKey };
