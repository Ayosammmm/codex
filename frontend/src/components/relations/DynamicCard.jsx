import { Link } from 'react-router';
import { characterName, relationCategory, relationLabel, relationNature, relationRole, relationTone } from '@/config/characters';
import { CharacterAvatar } from '@/components/characters/CharacterAvatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { cx } from '@/components/ui/cx';
import { dynamicType } from '@/utils/dynamics';
import { universePath } from '@/utils/universe';
import styles from './DynamicCard.module.scss';

/** Tensions entre deux groupes : « Ana contre Bob, Cid contre Dan » (et « … » au-delà de quatre). */
const tensionsText = (d, n) => `${d.tensions.slice(0, 4).map(([x, y]) => `${n(x)} contre ${n(y)}`).join(', ')}${d.tensions.length > 4 ? '…' : ''}`;

const list = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`);

/** Phrase qui résume une dynamique (noms des personnages) : affichée en infobulle. */
function dynamicSentence(d, byId) {
  const n = (id) => characterName(byId.get(id));
  const others = d.members.filter((id) => id !== d.focus).map(n);
  const all = list(d.members.map(n));
  const plural = (names, one, many) => (names.length > 1 ? many : one);
  switch (d.type) {
    case 'triangle':
      return `${n(d.focus)} est lié·e sentimentalement à ${list(others)}, qui ne le sont pas entre eux.`;
    case 'band':
      return `${all} sont tous liés positivement.`;
    case 'split-band': {
      const tensions = d.links.filter((l) => l.link.sign < 0).map((l) => `${n(l.a)} et ${n(l.b)}`);
      return `${all} forment une bande, mais ${list(tensions)} s’opposent.`;
    }
    case 'trio':
      return `${all} s’apprécient mutuellement.`;
    case 'torn': {
      const friends = d.members.filter((id) => !d.pair.includes(id)).map(n);
      return `${list(friends)} ${plural(friends, 'apprécie', 'apprécient')} ${n(d.pair[0])} et ${n(d.pair[1])}, qui s’opposent.`;
    }
    case 'common-enemy':
      return `${list(others)}, alliés, s’opposent ${others.length > 2 ? 'tous' : 'tous deux'} à ${n(d.focus)}.`;
    case 'conflict':
      return `${all} s’opposent tous entre eux.`;
    case 'disciples':
      return `${list(others)}, liés hiérarchiquement à ${n(d.focus)}, s’opposent.`;
    case 'forbidden-love': {
      const opposed = d.members.filter((id) => !d.pair.includes(id)).map(n);
      return `${n(d.pair[0])} et ${n(d.pair[1])} s’aiment, mais ${list(opposed)} ${plural(opposed, 's’y oppose', 's’y opposent')} : la famille fait obstacle.`;
    }
    case 'love-chain':
      return `${list(d.loves.map(([from, to]) => `${n(from)} aime ${n(to)}`))}, sans retour.`;
    case 'toxic': {
      const [a, b] = d.members;
      const l = d.links[0]?.link;
      const holder = l?.lead_id != null && relationNature(l.relation_type)?.key === 'hold' ? l.lead_id : null;
      return holder ? `${n(holder)} a de l’emprise sur ${n(holder === a ? b : a)}.` : `Entre ${n(a)} et ${n(b)}, l’amour fait du mal.`;
    }
    case 'lineage': {
      const columns = [...Array(d.span).keys()].map((g) => list(d.members.filter((id) => d.generations.get(id) === g).map(n)));
      return `${d.span} générations : ${columns.join(', puis ')}.`;
    }
    case 'challenged':
      return `Au sein de « ${d.group.name} », ${list(d.challenges.map((c) => `${n(c.rebel)} (${c.rebelRole}) conteste ${n(c.chief)} (${c.chiefRole})`))}.`;
    case 'double-agent':
      return `${n(d.focus)} est membre de « ${d.groups[0].name} » et de « ${d.groups[1].name} », en conflit (${tensionsText(d, n)}).`;
    case 'defector':
      return `${n(d.focus)} a quitté « ${d.groups[0].name} » pour « ${d.groups[1].name} », en conflit avec lui (${tensionsText(d, n)}).`;
    case 'explosive': {
      const tensions = d.links.filter((l) => l.link.sign < 0).map((l) => `${n(l.a)} et ${n(l.b)}`);
      return `À « ${d.place.name} », ${list(tensions)} se trouvent en ce moment au même endroit, et s’opposent.`;
    }
    case 'family':
      return `${all} forment une famille.`;
    case 'family-feud': {
      const tensions = d.links.filter((l) => l.link.sign < 0).map((l) => `${n(l.a)} et ${n(l.b)}`);
      return `Au sein de la famille (${all}), ${list(tensions)} s’opposent.`;
    }
    case 'hub':
      return `${n(d.focus)} est lié·e positivement à ${list(others)} (hors famille) : un point de rencontre.`;
    case 'outcast':
      return `${n(d.focus)} n’a que des relations négatives : ${list(others)}.`;
    case 'black-sheep':
      return `Au sein de « ${d.group.name} », ${n(d.focus)} s’oppose à ${list(others)}.`;
    case 'divided': {
      const tensions = d.links.map((l) => `${n(l.a)} et ${n(l.b)}`);
      return `${list(tensions)} s’opposent au sein de « ${d.group.name} ».`;
    }
    default:
      return '';
  }
}

/** Archétype d'une relation : celui de sa nature, sinon celui enregistré. */
const categoryOf = (link) => relationCategory(relationNature(link.relation_type)?.category || link.category);

const SIGN = { 1: { key: 'positive', symbol: '+' }, '-1': { key: 'negative', symbol: '−' }, 0: { key: 'neutral', symbol: '=' } };

// Zone occupée par les personnages, en % de la carte (marges pour les avatars et les prénoms)
const AREA = { x: [12, 88], y: [14, 78] };
// Disposition en étoile : toute la hauteur, pour allonger le fil entre le pivot et le personnage du bas
const STAR_AREA = { x: [12, 88], y: [14, 86] };

/**
 * Positions des personnages sur la carte, en % : en cercle, le personnage pivot (`focus`) en haut, ou la paire
 * d'ennemis (`pair`) en bas, de part et d'autre ; puis étirées pour remplir la carte (un triangle n'occupe sinon
 * que le haut du cercle). Deux personnages : côte à côte, à mi-hauteur.
 */
function layout(members, focus, pair, { offset = 0, area = AREA, linked = () => false } = {}) {
  // Avec une paire, le pivot (un seul ami commun) reste parmi les autres, en haut
  const rest = members.filter((id) => (pair ? !pair.includes(id) : id !== focus));
  // Avec une paire en bas : chacun du côté de celui des deux auquel il est lié (fils qui ne se croisent pas).
  // Le cercle est parcouru dans le sens horaire depuis le haut à gauche : le second de la paire est en bas à
  // gauche, le premier en bas à droite.
  if (pair) {
    const side = (id) => (linked(id, pair[1]) && !linked(id, pair[0]) ? 0 : linked(id, pair[0]) && !linked(id, pair[1]) ? 2 : 1);
    rest.sort((a, b) => side(a) - side(b));
  }
  const ordered = pair ? [...rest, ...pair] : focus != null ? [focus, ...rest] : members;
  const n = ordered.length;
  const step = (2 * Math.PI) / n;
  // Paire : ses deux personnages (les derniers) encadrent le bas du cercle
  const start = (pair && n > 2 ? Math.PI / 2 - (n - 1.5) * step : -Math.PI / 2) + offset * step;
  const raw = ordered.map((_, i) => {
    const angle = n === 2 ? Math.PI * i : start + step * i;
    return { x: Math.cos(angle), y: n === 2 ? 0 : Math.sin(angle) };
  });
  const span = (axis) => {
    const values = raw.map((p) => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const fit = (axis, v) => {
    const [min, max] = span(axis);
    const [lo, hi] = area[axis];
    return max - min < 1e-6 ? (lo + hi) / 2 : lo + ((v - min) / (max - min)) * (hi - lo);
  };
  return new Map(ordered.map((id, i) => [id, { x: fit('x', raw[i].x), y: fit('y', raw[i].y) }]));
}

/**
 * Lignée : une colonne par génération, de la plus ancienne (à gauche) à la plus récente (à droite) ;
 * la carte est plus large que haute, les générations y ont la place de respirer.
 */
function generationLayout(generations, span) {
  const columns = [...Array(span).keys()].map((g) => [...generations].filter(([, gen]) => gen === g).map(([id]) => id));
  const positions = new Map();
  columns.forEach((column, g) => {
    const x = span === 1 ? 50 : AREA.x[0] + ((AREA.x[1] - AREA.x[0]) * g) / (span - 1);
    column.forEach((id, i) => {
      const y = column.length === 1 ? (AREA.y[0] + AREA.y[1]) / 2 : AREA.y[0] + ((AREA.y[1] - AREA.y[0]) * i) / (column.length - 1);
      positions.set(id, { x, y });
    });
  });
  return positions;
}

/**
 * Pivot lié à 3 personnages ou plus (ennemi commun, triangle amoureux, mentor…) : au centre, les autres en cercle
 * autour (leurs fils partent du centre comme des rayons, sans se croiser).
 */
function starLayout(members, focus) {
  // Cercle tourné d'un demi-cran : personne juste au-dessus du pivot (il le cacherait)
  const around = layout(members.filter((id) => id !== focus), null, null, { offset: 0.5, area: STAR_AREA });
  // Centre : au tiers supérieur de la zone (les personnages du haut sont écartés sur les côtés), pour laisser
  // la place à son prénom et au point du fil vers le personnage du bas
  return new Map([[focus, { x: (STAR_AREA.x[0] + STAR_AREA.x[1]) / 2, y: STAR_AREA.y[0] + (STAR_AREA.y[1] - STAR_AREA.y[0]) * 0.3 }], ...around]);
}

// Points des fils : position sur le fil (0 = premier personnage, 1 = second), du milieu vers les bouts,
// et écart minimal entre deux points (en px, sur une carte d'environ 340 × 190)
const KNOT_STOPS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
const KNOT_GAP = 26;
const NODE_GAP = 34; // un point ne se cache pas sous un avatar
const PX = { x: 3.4, y: 1.9 };

/**
 * Position du point de chaque fil, en % : au milieu, sauf s'il chevaucherait un point déjà placé (fils qui se
 * croisent, comme les diagonales d'un carré) ou un avatar (fil qui passe sous un personnage) : il glisse alors le
 * long de son fil. Sans place libre, le moins gênant.
 */
function knotPositions(links, positions) {
  const placed = [];
  const nodes = [...positions.values()];
  const distance = (k, o) => Math.hypot((k.x - o.x) * PX.x, (k.y - o.y) * PX.y);
  // Gêne d'une position : 0 si libre, sinon chevauchement total avec les points et avatars proches
  const overlap = (k) =>
    placed.reduce((sum, o) => sum + Math.max(0, KNOT_GAP - distance(k, o)), 0) + nodes.reduce((sum, o) => sum + Math.max(0, NODE_GAP - distance(k, o)), 0);
  return links.map(({ a, b }) => {
    const p = positions.get(a);
    const q = positions.get(b);
    const at = (t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const candidates = KNOT_STOPS.map(at);
    const knot = candidates.find((k) => overlap(k) === 0) || candidates.reduce((best, k) => (overlap(k) < overlap(best) ? k : best));
    placed.push(knot);
    return knot;
  });
}

/** Détail d'une relation (infobulle du fil) : « Alice (Parent) — Bob (Enfant) », nature, archétype et ton. */
function LinkDetails({ a, b, link, byId }) {
  const named = (id) => {
    const role = relationRole(link, id);
    return role ? `${characterName(byId.get(id))} (${role})` : characterName(byId.get(id));
  };
  const category = categoryOf(link);
  return (
    <span className={styles.tip}>
      <strong>
        {named(a)} — {named(b)}
      </strong>
      <span>{[relationLabel(link) || category?.label, relationTone(link.tone)?.label].filter(Boolean).join(' · ') || 'Relation'}</span>
    </span>
  );
}

/**
 * Carte d'une dynamique : les personnages en cercle, reliés par des fils (vert : lien positif, rouge : négatif,
 * gris : neutre). Le détail d'une relation s'affiche au survol du point au milieu de son fil ; le résumé et
 * l'explication du type, au survol du titre.
 * `compact` : version réduite (fiche personnage), sans les prénoms.
 */
export function DynamicCard({ universe, dynamic: d, byId, compact = false }) {
  const type = dynamicType(d.type);
  const linked = (x, y) => d.links.some(({ a, b }) => (a === x && b === y) || (a === y && b === x));
  const positions = d.generations
    ? generationLayout(d.generations, d.span)
    : d.focus != null && !d.pair && d.members.length >= 4
      ? starLayout(d.members, d.focus)
      : layout(d.members, d.focus, d.pair, { linked });
  const knots = knotPositions(d.links, positions);
  const sentence = dynamicSentence(d, byId);

  return (
    <article className={cx(styles.card, compact && styles.compact)} style={{ '--dynamic': type.color }} aria-label={`${type.label} : ${sentence}`}>
      <header className={styles.header}>
        <Tooltip
          wide
          focusable
          className={styles.type}
          content={
            <span className={styles.tip}>
              <strong>{sentence}</strong>
              <span>{type.description}</span>
            </span>
          }
        >
          {type.label}
        </Tooltip>
        {(d.group || d.groups || d.place) && <span className={styles.group}>{d.group?.name || d.place?.name || d.groups.map((g) => g.name).join(' / ')}</span>}
      </header>

      <div className={styles.map}>
        {/* Fils entre les personnages (repère 100 × 100, étiré à la taille de la carte) */}
        <svg className={styles.wires} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {d.links.map(({ a, b, link }) => {
            const p = positions.get(a);
            const q = positions.get(b);
            return <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={styles[`wire-${SIGN[link.sign]?.key || 'neutral'}`]} />;
          })}
        </svg>

        {/* Point sur chaque fil (au milieu, ou décalé s'il en chevauche un autre) : archétype (couleur) et signe ; détail au survol */}
        {d.links.map(({ a, b, link }, i) => {
          const sign = SIGN[link.sign] || SIGN[0];
          return (
            <Tooltip
              key={`${a}-${b}`}
              focusable
              className={cx(styles.knot, styles[`knot-${sign.key}`])}
              style={{ left: `${knots[i].x}%`, top: `${knots[i].y}%`, '--category': categoryOf(link)?.color }}
              content={<LinkDetails a={a} b={b} link={link} byId={byId} />}
            >
              {sign.symbol}
            </Tooltip>
          );
        })}

        {/* Personnages */}
        {d.members.map((id) => {
          const c = byId.get(id);
          const { x, y } = positions.get(id);
          return (
            <Link
              key={id}
              to={universePath(universe, `personnages/${id}`)}
              className={cx(styles.node, id === d.focus && styles.focus)}
              style={{ left: `${x}%`, top: `${y}%` }}
              title={characterName(c)}
            >
              <CharacterAvatar character={c} round className={styles.avatar} />
              {!compact && <span className={styles.name}>{c?.firstname || characterName(c)}</span>}
            </Link>
          );
        })}
      </div>
    </article>
  );
}
