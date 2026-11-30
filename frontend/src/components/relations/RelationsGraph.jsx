import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { uploadUrl } from '@/api/client';
import { characterName, relationCategory, relationLabel, relationNature, relationRole, relationTone } from '@/config/characters';
import { Button } from '@/components/ui/Button';
import { Focus, Minus, Plus } from '@/components/ui/icons';
import { Switch } from '@/components/ui/Switch';
import { cx } from '@/components/ui/cx';
import { buildRelationGraph } from '@/utils/dynamics';
import { universePath } from '@/utils/universe';
import styles from './RelationsGraph.module.scss';

/**
 * Carte des relations, à la manière de la vue graphe d'Obsidian : chaque personnage est un point (plus gros s'il a
 * plus de relations), chaque relation un fil (vert : positive, rouge : négative, gris : neutre). Une simulation
 * physique place les personnages : les fils les rapprochent (les liens négatifs moins que les autres), tous se
 * repoussent un peu ; les personnages très reliés se retrouvent au centre de leur entourage.
 * - survol : le personnage, ses proches et leurs fils ressortent ; clic : sa fiche
 * - glisser un personnage le déplace ; glisser le fond déplace la carte ; molette ou pincement : zoom
 */

// --- Simulation ----------------------------------------------------------------------------------
const CHARGE = -320; // répulsion entre deux personnages
const GRAVITY = 0.045; // attraction vers le centre (garde les groupes isolés à portée)
const VELOCITY_DECAY = 0.4;
const ALPHA_MIN = 0.002;
const ALPHA_DECAY = 1 - ALPHA_MIN ** (1 / 300); // ~300 étapes pour se stabiliser
const COLLIDE_GAP = 8;

const radiusOf = (degree) => Math.min(34, 13 + 4 * Math.sqrt(degree));
const hueFromText = (text = '') => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
const SIGN_KEY = { 1: 'positive', '-1': 'negative', 0: 'neutral' };

/** Une étape de simulation (forces : fils, répulsion, gravité, collisions), à l'intensité `alpha`. */
function step(nodes, links, alpha) {
  for (const l of links) {
    const { source: a, target: b } = l;
    let dx = b.x + b.vx - a.x - a.vx;
    let dy = b.y + b.vy - a.y - a.vy;
    const dist = Math.hypot(dx, dy) || 1;
    const k = ((dist - l.distance) / dist) * alpha * l.strength;
    dx *= k;
    dy *= k;
    b.vx -= dx * l.bias;
    b.vy -= dy * l.bias;
    a.vx += dx * (1 - l.bias);
    a.vy += dy * (1 - l.bias);
  }
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d2 = Math.max(dx * dx + dy * dy, 25);
      if (d2 > 640000) continue; // au-delà de 800 px : négligeable
      const w = (CHARGE * alpha) / d2;
      a.vx += dx * w;
      a.vy += dy * w;
      b.vx -= dx * w;
      b.vy -= dy * w;
    }
    a.vx -= a.x * GRAVITY * alpha;
    a.vy -= a.y * GRAVITY * alpha;
  }
  for (const n of nodes) {
    if (n.fx != null) {
      n.x = n.fx;
      n.y = n.fy;
      n.vx = n.vy = 0;
      continue;
    }
    n.vx *= 1 - VELOCITY_DECAY;
    n.vy *= 1 - VELOCITY_DECAY;
    n.x += n.vx;
    n.y += n.vy;
  }
  // Collisions : deux personnages ne se recouvrent pas
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const [a, b] = [nodes[i], nodes[j]];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const min = a.r + b.r + COLLIDE_GAP;
      const d = Math.hypot(dx, dy) || 0.01;
      if (d >= min) continue;
      const push = ((min - d) / d) * 0.5;
      if (a.fx == null) {
        a.x -= dx * push;
        a.y -= dy * push;
      }
      if (b.fx == null) {
        b.x += dx * push;
        b.y += dy * push;
      }
    }
  }
}

/** Personnages (avec leurs relations) → nœuds et fils de la simulation. */
function buildGraph(characters, includeIsolated) {
  const graph = buildRelationGraph(characters);
  const byId = new Map(characters.map((c) => [c.id, c]));
  const ids = [...graph.keys()].filter((id) => includeIsolated || graph.get(id).size);
  // Départ en spirale (phyllotaxie) : les plus reliés au centre
  ids.sort((a, b) => graph.get(b).size - graph.get(a).size || a - b);
  const nodes = ids.map((id, i) => {
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    const dist = 30 * Math.sqrt(i + 0.5);
    const degree = graph.get(id).size;
    return { id, character: byId.get(id), degree, r: radiusOf(degree), x: dist * Math.cos(angle), y: dist * Math.sin(angle), vx: 0, vy: 0, fx: null, fy: null };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const links = [];
  for (const a of ids) {
    for (const [b, link] of graph.get(a)) {
      if (b < a || !nodeById.has(b)) continue;
      const [source, target] = [nodeById.get(a), nodeById.get(b)];
      const intensity = link.intensity || 3;
      links.push({
        key: `${a}-${b}`,
        source,
        target,
        link,
        // Lien fort et positif : court ; lien négatif : plus long (les ennemis restent à distance)
        distance: (link.sign < 0 ? 120 : 70) + source.r + target.r - intensity * 4,
        strength: (0.6 + intensity / 6) / Math.min(source.degree, target.degree),
        bias: source.degree / (source.degree + target.degree),
      });
    }
  }
  return { nodes, links, neighbors: new Map(ids.map((id) => [id, new Set(graph.get(id).keys())])) };
}

/** Cadre englobant les personnages (avec la place des prénoms), en coordonnées de la simulation. */
function bounds(nodes) {
  if (!nodes.length) return { x: -100, y: -100, w: 200, h: 200 };
  const xs = nodes.flatMap((n) => [n.x - n.r, n.x + n.r]);
  const ys = nodes.flatMap((n) => [n.y - n.r, n.y + n.r + 18]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const clampZoom = (k) => Math.min(4, Math.max(0.15, k));

const SIGN_SYMBOL = { 1: '+', '-1': '−', 0: '=' };
/** Archétype d'une relation : celui de sa nature, sinon celui enregistré. */
const categoryOf = (link) => relationCategory(relationNature(link.relation_type)?.category || link.category);

/** Détail d'une relation (infobulle du point) : « Alice (Parent) — Bob (Enfant) », puis nature, archétype et ton. */
function linkDetails({ source, target, link }) {
  const named = (n) => {
    const role = relationRole(link, n.id);
    return role ? `${characterName(n.character)} (${role})` : characterName(n.character);
  };
  const detail = [relationLabel(link) || categoryOf(link)?.label, relationTone(link.tone)?.label].filter(Boolean).join(' · ');
  return { who: `${named(source)} — ${named(target)}`, detail: detail || 'Relation' };
}

export function RelationsGraph({ universe, characters }) {
  const navigate = useNavigate();
  const [includeIsolated, setIncludeIsolated] = useState(false);
  const [showKnots, setShowKnots] = useState(false); // points au milieu des fils (nature des relations), masqués par défaut
  const { nodes, links, neighbors } = useMemo(() => buildGraph(characters, includeIsolated), [characters, includeIsolated]);
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const [size, setSize] = useState({ width: 800, height: 560 });
  const [view, setView] = useState({ k: 1, x: 400, y: 280 }); // zoom et décalage (px écran)
  const [, setFrame] = useState(0); // nouvelle image de la simulation
  const [hovered, setHovered] = useState(null);
  const [activeLink, setActiveLink] = useState(null); // point survolé (ou touché) : clé du fil
  const sim = useRef({ alpha: 1, alphaTarget: 0, running: false, raf: 0 });
  const autoFit = useRef(true); // recadrage automatique tant que l'utilisateur n'a pas déplacé la carte
  const gesture = useRef(null); // { type: 'pan' | 'node' | 'pinch', ... }
  const pointers = useRef(new Map());

  // Taille de la carte
  useEffect(() => {
    const el = wrapRef.current;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = (nodesToFit = nodes) => {
    const b = bounds(nodesToFit);
    const k = clampZoom(Math.min(size.width / (b.w + 60), size.height / (b.h + 60), 1.6));
    setView({ k, x: size.width / 2 - (b.x + b.w / 2) * k, y: size.height / 2 - (b.y + b.h / 2) * k });
  };
  const fitRef = useRef(fit);
  // Carte redimensionnée : recadrée, sauf si l'utilisateur l'a déplacée
  useEffect(() => {
    if (autoFit.current) fitRef.current();
  }, [size]);

  // Simulation : une étape par image, jusqu'à stabilisation
  const restart = (alpha = 1) => {
    const s = sim.current;
    s.alpha = Math.max(s.alpha, alpha);
    if (s.running) return;
    s.running = true;
    const tick = () => {
      s.alpha += (s.alphaTarget - s.alpha) * ALPHA_DECAY;
      step(nodes, links, s.alpha);
      if (autoFit.current) fitRef.current();
      setFrame((f) => f + 1);
      if (s.alpha < ALPHA_MIN && s.alphaTarget === 0) {
        s.running = false;
        return;
      }
      s.raf = requestAnimationFrame(tick);
    };
    s.raf = requestAnimationFrame(tick);
  };
  const restartRef = useRef(restart);
  // Versions à jour (taille, nœuds) pour la boucle d'animation et les effets
  useLayoutEffect(() => {
    fitRef.current = fit;
    restartRef.current = restart;
  });

  useEffect(() => {
    autoFit.current = true;
    const s = sim.current;
    s.alpha = 1;
    // Premières étapes sans affichage : la carte apparaît déjà presque en place
    for (let i = 0; i < 120; i++) {
      s.alpha += (0 - s.alpha) * ALPHA_DECAY;
      step(nodes, links, s.alpha);
    }
    restartRef.current();
    return () => {
      cancelAnimationFrame(s.raf);
      s.running = false;
    };
  }, [nodes, links]);

  // Molette : zoom autour du pointeur (écouteur non passif, pour empêcher le défilement de la page)
  useEffect(() => {
    const svg = svgRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      autoFit.current = false;
      const rect = svg.getBoundingClientRect();
      const [px, py] = [e.clientX - rect.left, e.clientY - rect.top];
      setView((v) => {
        const k = clampZoom(v.k * Math.exp(-e.deltaY * 0.0015));
        return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (factor) => {
    autoFit.current = false;
    setView((v) => {
      const k = clampZoom(v.k * factor);
      const [cx, cy] = [size.width / 2, size.height / 2];
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
  };

  // --- Pointeur : déplacer un personnage, la carte, ou zoomer à deux doigts ----------------------
  const local = (e) => {
    const rect = svgRef.current.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };
  const toSim = ([px, py]) => [(px - view.x) / view.k, (py - view.y) / view.k];

  const onPointerDown = (e, node = null) => {
    e.stopPropagation();
    svgRef.current.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    autoFit.current = false;
    if (pointers.current.size === 2) {
      // Deux doigts : zoom (le geste précédent est abandonné)
      if (gesture.current?.type === 'node') gesture.current.node.fx = gesture.current.node.fy = null;
      const [p, q] = [...pointers.current.values()];
      gesture.current = { type: 'pinch', distance: Math.hypot(p[0] - q[0], p[1] - q[1]), view };
      return;
    }
    const start = local(e);
    if (node) {
      node.fx = node.x;
      node.fy = node.y;
      gesture.current = { type: 'node', node, start, moved: false };
      sim.current.alphaTarget = 0.3;
      restart(0.3);
    } else {
      setActiveLink(null);
      gesture.current = { type: 'pan', start, view, moved: false };
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    const point = local(e);
    pointers.current.set(e.pointerId, point);
    const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch') {
      const [p, q] = [...pointers.current.values()];
      const k = clampZoom(g.view.k * (Math.hypot(p[0] - q[0], p[1] - q[1]) / g.distance));
      const [cx, cy] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      setView({ k, x: cx - ((cx - g.view.x) * k) / g.view.k, y: cy - ((cy - g.view.y) * k) / g.view.k });
      return;
    }
    if (Math.hypot(point[0] - g.start[0], point[1] - g.start[1]) > 4) g.moved = true;
    if (g.type === 'node') {
      [g.node.fx, g.node.fy] = toSim(point);
    } else if (g.moved) {
      setView({ ...g.view, x: g.view.x + point[0] - g.start[0], y: g.view.y + point[1] - g.start[1] });
    }
  };

  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size) {
      // Un doigt levé pendant un pincement : la carte suit le doigt restant
      const [rest] = pointers.current.values();
      gesture.current = { type: 'pan', start: rest, view, moved: true };
      return;
    }
    gesture.current = null;
    if (g?.type !== 'node') return;
    g.node.fx = g.node.fy = null;
    sim.current.alphaTarget = 0;
    // Simple clic (ou toucher) sur un personnage : sa fiche
    if (!g.moved) navigate(universePath(universe, `personnages/${g.node.id}`));
  };

  // --- Rendu -------------------------------------------------------------------------------------
  const active = activeLink ? links.find((l) => l.key === activeLink) : null;
  // Survol d'un personnage : lui et ses proches ; d'un point : les deux personnages de la relation
  const focus = active ? new Set([active.source.id, active.target.id]) : hovered != null ? new Set([hovered, ...(neighbors.get(hovered) || [])]) : null;
  const isLit = (l) => (active ? l === active : focus && (l.source.id === hovered || l.target.id === hovered));
  const knotRadius = 7 / Math.sqrt(view.k); // à l'écran : 7 px à 100 %, un peu plus petit de loin
  const details = active && linkDetails(active);
  // Infobulle au-dessus du point (en dessous s'il est trop près du haut), sans sortir de la carte sur les côtés
  const tipAt = active && {
    left: Math.min(Math.max(((active.source.x + active.target.x) / 2) * view.k + view.x, 130), Math.max(130, size.width - 130)),
    top: ((active.source.y + active.target.y) / 2) * view.k + view.y,
  };
  const showLabel = (n) => (focus ? focus.has(n.id) : view.k >= 0.9 || n.r * view.k >= 20);
  const labelSize = 12 / view.k;

  return (
    <div className={styles.wrap}>
      <div ref={wrapRef} className={styles.map}>
        <svg
          ref={svgRef}
          className={styles.svg}
          width={size.width}
          height={size.height}
          onPointerDown={(e) => onPointerDown(e)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="img"
          aria-label={`Carte des relations : ${nodes.length} personnages, ${links.length} relations`}
        >
          <defs>
            <clipPath id="relations-graph-avatar" clipPathUnits="objectBoundingBox">
              <circle cx="0.5" cy="0.5" r="0.5" />
            </clipPath>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {links.map((l) => {
              const lit = isLit(l);
              return (
                <line
                  key={l.key}
                  x1={l.source.x}
                  y1={l.source.y}
                  x2={l.target.x}
                  y2={l.target.y}
                  className={cx(styles.link, styles[SIGN_KEY[l.link.sign] || 'neutral'], focus && !lit && styles.dimmed, lit && styles.lit)}
                  strokeWidth={(1 + (l.link.intensity || 2) * 0.4) / Math.sqrt(view.k)}
                />
              );
            })}
            {/* Point au milieu de chaque fil : archétype (bordure), signe ; détail au survol ou au toucher */}
            {showKnots && links.map((l) => {
              const sign = SIGN_KEY[l.link.sign] || 'neutral';
              return (
                <g
                  key={l.key}
                  className={cx(styles.knot, styles[`knot-${sign}`], focus && !isLit(l) && styles.dimmed, l === active && styles.knotActive)}
                  transform={`translate(${(l.source.x + l.target.x) / 2} ${(l.source.y + l.target.y) / 2})`}
                  style={{ '--category': categoryOf(l.link)?.color }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setActiveLink(l.key === activeLink && e.pointerType === 'touch' ? null : l.key);
                  }}
                  onPointerEnter={(e) => e.pointerType !== 'touch' && !gesture.current && setActiveLink(l.key)}
                  onPointerLeave={(e) => e.pointerType !== 'touch' && setActiveLink((k) => (k === l.key ? null : k))}
                >
                  <circle r={knotRadius} />
                  <text fontSize={knotRadius * 1.3} dy="0.36em">
                    {SIGN_SYMBOL[l.link.sign] ?? '='}
                  </text>
                </g>
              );
            })}
            {nodes.map((n) => {
              const c = n.character;
              const image = uploadUrl(c?.avatar, 72, 72);
              return (
                <g
                  key={n.id}
                  className={cx(styles.node, focus && !focus.has(n.id) && styles.dimmed, n.id === hovered && styles.hovered)}
                  transform={`translate(${n.x} ${n.y})`}
                  onPointerDown={(e) => onPointerDown(e, n)}
                  onPointerEnter={() => !gesture.current && setHovered(n.id)}
                  onPointerLeave={() => !gesture.current && setHovered(null)}
                >
                  <title>{`${characterName(c)} : ${n.degree} relation${n.degree > 1 ? 's' : ''}`}</title>
                  <circle r={n.r + 2.5} className={styles.ring} style={c?.colors?.primary ? { '--ring': c.colors.primary } : undefined} />
                  {image ? (
                    <image href={image} x={-n.r} y={-n.r} width={n.r * 2} height={n.r * 2} preserveAspectRatio="xMidYMid slice" clipPath="url(#relations-graph-avatar)" />
                  ) : (
                    <>
                      <circle r={n.r} className={styles.initialsBg} style={{ '--hue': hueFromText(`${c?.firstname}${c?.name}`) }} />
                      <text className={styles.initials} fontSize={n.r * 0.75} dy="0.35em">
                        {characterName(c).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                      </text>
                    </>
                  )}
                  {showLabel(n) && (
                    <text className={styles.label} y={n.r + 4 + labelSize} fontSize={labelSize}>
                      {c?.firstname || characterName(c)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {details && (
          <div className={cx(styles.tip, tipAt.top < 90 && styles.tipBelow)} style={tipAt} role="status">
            <strong>{details.who}</strong>
            <span>{details.detail}</span>
          </div>
        )}

        <div className={styles.controls}>
          <Button size="sm" variant="ghost" iconOnly icon={Plus} aria-label="Zoomer" onClick={() => zoomBy(1.3)} />
          <Button size="sm" variant="ghost" iconOnly icon={Minus} aria-label="Dézoomer" onClick={() => zoomBy(1 / 1.3)} />
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon={Focus}
            aria-label="Recentrer"
            onClick={() => {
              autoFit.current = true;
              fit();
            }}
          />
        </div>
      </div>

      <div className={styles.footer}>
        <ul className={styles.legend}>
          <li><span className={cx(styles.swatch, styles.positive)} /> Positive</li>
          <li><span className={cx(styles.swatch, styles.negative)} /> Négative</li>
          <li><span className={cx(styles.swatch, styles.neutral)} /> Neutre</li>
          <li className={styles.hint}>Taille : nombre de relations. Survol : ses proches ; clic : sa fiche. Point d’un fil : la relation.</li>
        </ul>
        <div className={styles.options}>
          <label className={styles.isolated}>
            <Switch
              checked={showKnots}
              onChange={(on) => {
                setShowKnots(on);
                if (!on) setActiveLink(null);
              }}
              aria-label="Afficher les natures des relations"
            />
            <span>Natures des relations</span>
          </label>
          <label className={styles.isolated}>
            <Switch checked={includeIsolated} onChange={setIncludeIsolated} aria-label="Afficher les personnages sans relation" />
            <span>Personnages sans relation</span>
          </label>
        </div>
      </div>
    </div>
  );
}
