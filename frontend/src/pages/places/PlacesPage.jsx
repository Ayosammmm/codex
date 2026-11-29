import { Link, useOutletContext } from 'react-router';
import { CircleAlert, MapPin, Plus } from '@/components/ui/icons';
import { SORTS, searchText } from '@/config/places';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { EmptyState, Spinner } from '@/components/ui/Feedback';
import { GroupedSections } from '@/components/entity/GroupedSections';
import { ListToolbar } from '@/components/entity/ListToolbar';
import { groupItems, useListState } from '@/components/entity/useListState';
import { MapExplorer } from '@/components/places/MapExplorer';
import { PlaceGallery, PlaceTree, placeColumns } from '@/components/places/PlaceViews';
import { EntityTable } from '@/components/entity/EntityTable';
import { TableControls } from '@/components/entity/TableControls';
import { useTableState } from '@/components/entity/useTableState';
import { useEditorsColumn } from '@/components/entity/useEditorsColumn';
import { useModFieldColumns } from '@/mods/useModFieldColumns';
import { useCollectionsColumn } from '@/components/collections/useCollectionsColumn';
import { plural, universePath } from '@/utils/universe';
import styles from '../ListPage.module.scss';
import { usePlaceReferences } from './usePlaceReferences';
import { usePermissions } from '@/auth/auth';
import { timestampColumns, withColumnFeatures } from '@/components/entity/columnSorts';
import { useCharacterPositions } from '@/api/roleplay';
import { getModulesState, isModuleEnabled } from '@/config/modules';


/** Archive des lieux d'un univers : recherche, tri, filtres, regroupement ; galerie, arborescence ou tableau. */
export default function PlacesPage() {
  const { canCreate } = usePermissions();
  const { universe } = useOutletContext();
  const { places, characters, criteria, modules } = usePlaceReferences(universe);
  // Module Roleplay : personnages présents dans chaque lieu (dernier message dans son fil)
  const roleplayOn = isModuleEnabled(getModulesState(universe), 'roleplay');
  const positions = useCharacterPositions(universe.id, { enabled: roleplayOn });
  const charactersById = new Map((characters.data || []).map((c) => [c.id, c]));
  const presentOf = (p) => (positions.byPlace.get(p.id) || []).map((r) => charactersById.get(r.characterId)).filter(Boolean);
  // Vue « Carte » avec le module Carte
  const VIEWS = modules.map ? ['gallery', 'tree', 'map', 'table'] : ['gallery', 'tree', 'table'];

  const linkTo = (p) => universePath(universe, `lieux/${p.id}`);
  const editorsColumn = useEditorsColumn('place');
  const collectionsColumn = useCollectionsColumn('place');
  const modColumns = useModFieldColumns('place');
  // Toutes les colonnes triables, filtrables et regroupables (voir columnSorts.jsx), dates comprises
  const { sorts: allSorts, criteria: allCriteria, columns } = withColumnFeatures({ sorts: SORTS, criteria, columns: [...placeColumns({ linkTo, showGroups: modules.groups, presentOf: roleplayOn ? presentOf : null }), ...modColumns, collectionsColumn, editorsColumn, ...timestampColumns()].filter(Boolean), items: places.data || [] });
  const list = useListState(places.data || [], { sorts: allSorts, criteria: allCriteria, searchText, views: VIEWS, storageKey: 'codex:places-view', entityType: 'place' });
  const { state, actions, results } = list;
  const table = useTableState({ storageKey: 'codex:places-columns', columns, items: results, entityType: 'place' });
  const groupCriterion = allCriteria.find((c) => c.key === state.groupBy);
  // Tableau seul : la page tient dans l'écran et seul le tableau défile
  const fitScreen = state.view === 'table' && !groupCriterion && results.length > 0;

  const renderView = (items) => {
    if (state.view === 'table') {
      return (
        <EntityTable items={items} columns={columns} linkTo={linkTo} sort={{ key: state.sort, dir: state.dir }} onSort={actions.sortBy} fill={fitScreen} table={table} />
      );
    }
    if (state.view === 'tree') return <PlaceTree places={items} linkTo={linkTo} presentOf={presentOf} />;
    // La carte montre toute la hiérarchie (la recherche et les filtres ne s'y appliquent pas)
    if (state.view === 'map') return <MapExplorer universe={universe} places={places.data || []} linkTo={linkTo} presentOf={roleplayOn ? presentOf : null} />;
    return <PlaceGallery places={items} linkTo={linkTo} presentOf={presentOf} />;
  };

  const newButton = canCreate && (
    <Button as={Link} to={universePath(universe, 'lieux/nouveau')} variant="primary" icon={Plus}>
      Nouveau lieu
    </Button>
  );
  const total = places.data?.length ?? 0;

  return (
    <main className={cx(styles.main, fitScreen && styles.fitScreen)}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Lieux</h1>
          {places.data && (
            <p className={styles.count} aria-live="polite">
              {results.length === total ? plural(total, 'lieu', 'lieux') : `${results.length} sur ${plural(total, 'lieu', 'lieux')}`}
            </p>
          )}
        </div>
        {newButton}
      </header>

      {places.isPending ? (
        <Spinner label="Chargement des lieux…" />
      ) : places.error ? (
        <EmptyState icon={CircleAlert} title="Impossible de charger les lieux" action={<Button onClick={() => places.refetch()}>Réessayer</Button>}>
          {places.error.message}
        </EmptyState>
      ) : total === 0 ? (
        <EmptyState icon={MapPin} title="Aucun lieu pour l’instant" action={newButton}>
          Continents, villes, tavernes… Créez le premier lieu de « {universe.name} ».
        </EmptyState>
      ) : (
        <>
          <ListToolbar
            state={state}
            actions={actions}
            criteria={allCriteria}
            activeFilterCount={list.activeFilterCount}
            sorts={allSorts}
            views={VIEWS}
            searchPlaceholder="Rechercher par nom, type, groupe…"
            searchLabel="Rechercher un lieu"
          />
          <div className={styles.content}>
            {state.view === 'table' && results.length > 0 && (
              <TableControls table={table} columns={columns} criteria={allCriteria} resource="places" noun={['lieu', 'lieux']} />
            )}
            {results.length === 0 ? (
              <div className={styles.noResult}>
                <p>Aucun lieu ne correspond à ces critères.</p>
                <Button onClick={actions.clearFilters}>Effacer la recherche et les filtres</Button>
              </div>
            ) : groupCriterion && state.view !== 'map' ? (
              <GroupedSections groups={groupItems(results, groupCriterion, groupCriterion.options)} render={renderView} />
            ) : (
              renderView(results)
            )}
          </div>
        </>
      )}
    </main>
  );
}
