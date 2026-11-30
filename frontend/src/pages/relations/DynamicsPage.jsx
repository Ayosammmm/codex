import { useMemo, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router';
import { CircleAlert, CircleHelp, HeartHandshake, LayoutGrid, Network } from '@/components/ui/icons';
import { Segmented } from '@/components/ui/Segmented';
import { RelationsGraph } from '@/components/relations/RelationsGraph';
import { Tooltip } from '@/components/ui/Tooltip';
import { useEntityList } from '@/api/queries';
import { getModulesState, isModuleEnabled } from '@/config/modules';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { EmptyState, Spinner } from '@/components/ui/Feedback';
import { DynamicCard } from '@/components/relations/DynamicCard';
import { DYNAMIC_TYPES, buildRelationGraph, detectDynamics } from '@/utils/dynamics';
import { plural, universePath } from '@/utils/universe';
import list from '../ListPage.module.scss';
import styles from './DynamicsPage.module.scss';
import { useCharacterPositions } from '@/api/roleplay';

const VIEWS = [
  { value: 'dynamiques', label: 'Dynamiques', icon: LayoutGrid },
  { value: 'carte', label: 'Carte des relations', icon: Network },
];

/**
 * Dynamiques de groupe repérées dans les relations de l'univers : triangles amoureux,
 * bandes et trios soudés, amis des deux camps, ennemis communs, conflits, conflits dans un groupe.
 * Seconde vue (?vue=carte) : la carte de toutes les relations, à la manière de la vue graphe d'Obsidian.
 */
export default function DynamicsPage() {
  const { universe } = useOutletContext();
  const groupsOn = isModuleEnabled(getModulesState(universe), 'groups');
  const roleplayOn = isModuleEnabled(getModulesState(universe), 'roleplay');
  const characters = useEntityList('characters', universe.id);
  const groups = useEntityList('groups', universe.id, { enabled: groupsOn });
  // Réunions explosives : où se trouvent les personnages (module Roleplay)
  const positions = useCharacterPositions(universe.id, { enabled: roleplayOn });
  const places = useEntityList('places', universe.id, { enabled: roleplayOn });
  const [type, setType] = useState('');
  const [params, setParams] = useSearchParams();
  const view = params.get('vue') === 'carte' ? 'carte' : 'dynamiques';
  const setView = (value) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === 'carte') next.set('vue', 'carte');
        else next.delete('vue');
        return next;
      },
      { replace: true },
    );

  const { dynamics, byId, relationCount } = useMemo(() => {
    const chars = characters.data || [];
    const graph = buildRelationGraph(chars);
    return {
      dynamics: detectDynamics(chars, groupsOn ? groups.data || [] : [], roleplayOn ? { positions, places: places.data || [] } : {}),
      byId: new Map(chars.map((c) => [c.id, c])),
      relationCount: [...graph.values()].reduce((n, m) => n + m.size, 0) / 2,
    };
  }, [characters.data, groups.data, groupsOn, roleplayOn, positions, places.data]);

  const counts = Object.fromEntries(DYNAMIC_TYPES.map((t) => [t.key, dynamics.filter((d) => d.type === t.key).length]));
  const shown = type ? dynamics.filter((d) => d.type === type) : dynamics;

  return (
    <main className={`${list.main} ${styles.page}`}>
      <header className={list.header}>
        <div>
          <h1 className={cx(list.title, styles.title)}>
            Dynamiques
            <Tooltip
              wide
              focusable
              className={styles.help}
              content={
                <>
                  Déduites des relations entre personnages : le <strong>ton</strong> de chaque relation (ou, à défaut, son archétype) dit si le lien est
                  positif ou négatif. Trois personnages forment un trio stable quand leurs liens s’accordent, instable quand un lien contredit les deux autres.
                </>
              }
            >
              <CircleHelp aria-label="Comment les dynamiques sont repérées" />
            </Tooltip>
          </h1>
          <p className={list.count}>
            {characters.data ? `${plural(dynamics.length, 'dynamique')} repérée${dynamics.length > 1 ? 's' : ''} dans ${plural(relationCount, 'relation')}` : '…'}
          </p>
        </div>
        <Segmented label="Affichage" options={VIEWS} value={view} onChange={setView} />
      </header>

      {characters.isPending ? (
        <Spinner label="Analyse des relations…" />
      ) : characters.error ? (
        <EmptyState icon={CircleAlert} title="Impossible de charger les personnages" action={<Button onClick={() => characters.refetch()}>Réessayer</Button>}>
          {characters.error.message}
        </EmptyState>
      ) : view === 'carte' && relationCount > 0 ? (
        <RelationsGraph universe={universe} characters={characters.data} />
      ) : dynamics.length === 0 ? (
        <EmptyState
          icon={HeartHandshake}
          title="Aucune dynamique pour l’instant"
          action={
            <Button as={Link} to={universePath(universe, 'personnages')} variant="primary">
              Voir les personnages
            </Button>
          }
        >
          Ajoutez des relations entre personnages, avec leur archétype et leur ton : les triangles amoureux, trios soudés, ennemis communs et conflits
          apparaîtront ici. {relationCount > 0 && `(${plural(relationCount, 'relation')} pour le moment.)`}
        </EmptyState>
      ) : (
        <>
          <div className={styles.filters} role="group" aria-label="Filtrer par type de dynamique">
            <button type="button" className={cx(styles.filter, !type && styles.filterActive)} onClick={() => setType('')} aria-pressed={!type}>
              Toutes <span>{dynamics.length}</span>
            </button>
            {DYNAMIC_TYPES.filter((t) => counts[t.key]).map((t) => (
              <Tooltip key={t.key} wide content={t.description}>
                <button
                  type="button"
                  className={cx(styles.filter, type === t.key && styles.filterActive)}
                  style={{ '--dynamic': t.color }}
                  onClick={() => setType(type === t.key ? '' : t.key)}
                  aria-pressed={type === t.key}
                >
                  {t.label} <span>{counts[t.key]}</span>
                </button>
              </Tooltip>
            ))}
          </div>
          <ul className={styles.list}>
            {shown.map((d) => (
              <li key={d.key}>
                <DynamicCard universe={universe} dynamic={d} byId={byId} />
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
