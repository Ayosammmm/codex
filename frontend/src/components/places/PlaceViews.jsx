import { IMG } from '@/api/client';
import { Link } from 'react-router';
import { CornerDownRight, MapPin, MessagesSquare, Users } from '@/components/ui/icons';
import { characterName } from '@/config/characters';
import { childCount, nativeCount, placeImage } from '@/config/places';
import { AvatarStack, EntityBanner } from '@/components/entity/EntityBanner';
import { EntityTree } from '@/components/entity/EntityTree';
import { NameCell, dash } from '@/components/entity/EntityTable';
import { GroupLogo } from '@/components/groups/GroupLogo';
import { entityColorVars } from '@/theme/universeTheme';
import { plural } from '@/utils/universe';
import styles from './PlaceViews.module.scss';
import { namesOf } from '@/components/entity/columnSorts';

// Personnages présents dans un lieu (module Roleplay, voir useCharacterPositions) : `presentOf(lieu)` → personnages
const nobody = () => [];
const presentTitle = (present) => `Présents : ${present.map(characterName).join(', ')}`;

const natives = (place, max) =>
  [...(place.characters || [])].sort((a, b) => characterName(a).localeCompare(characterName(b), 'fr')).slice(0, max);

/** Logos des groupes qui contrôlent un lieu. */
function ControllingGroups({ groups = [], max = 3 }) {
  if (!groups.length) return null;
  return (
    <span className={styles.groups} title={`Contrôlé par ${groups.map((g) => g.name).join(', ')}`}>
      {groups.slice(0, max).map((g) => (
        <GroupLogo key={g.id} group={g} round className={styles.groupLogo} />
      ))}
      {groups.length > max && <span className={styles.more}>+{groups.length - max}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------

/** Galerie : grande image du lieu, nom en surimpression, type, lieu parent et habitants. */
export function PlaceGallery({ places, linkTo, presentOf = nobody }) {
  return (
    <ul className={styles.gallery}>
      {places.map((p) => {
        const count = nativeCount(p);
        const children = childCount(p);
        const present = presentOf(p);
        return (
          <li key={p.id}>
            <Link to={linkTo(p)} className={styles.card} style={entityColorVars(p.colors)}>
              <span className={styles.visual}>
                <EntityBanner src={placeImage(p, IMG.card)} className={styles.image} />
                <span className={styles.shade} aria-hidden />
                {p.type && <span className={styles.type}>{p.type.name}</span>}
                <span className={styles.titleBlock}>
                  <span className={styles.name}>{p.name}</span>
                  {p.parent && (
                    <span className={styles.parent}>
                      <CornerDownRight aria-hidden /> {p.parent.name}
                    </span>
                  )}
                </span>
              </span>
              <span className={styles.footer}>
                <AvatarStack members={natives(p, 4)} total={count} />
                <ControllingGroups groups={p.controllingGroups} />
                <span className={styles.stats}>
                  {count > 0 && (
                    <span title="Originaires">
                      <Users aria-hidden /> {count}
                    </span>
                  )}
                  {children > 0 && (
                    <span title="Sous-lieux">
                      <MapPin aria-hidden /> {children}
                    </span>
                  )}
                  {present.length > 0 && (
                    <span title={presentTitle(present)}>
                      <MessagesSquare aria-hidden /> {present.length}
                    </span>
                  )}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------

/**
 * Colonnes du tableau des lieux (voir EntityTable). `showGroups` : module Groupes actif ;
 * `presentOf` : personnages présents (module Roleplay), colonne « Présents » si fourni.
 */
export const placeColumns = ({ linkTo, showGroups, presentOf = null }) =>
  [
    {
      key: 'name', label: 'Lieu', sortKey: 'name', required: true,
      render: (p) => <NameCell to={linkTo(p)} visual={<EntityBanner src={placeImage(p, IMG.thumb)} className={styles.rowThumb} />}>{p.name}</NameCell>,
    },
    { key: 'type', label: 'Type', sortKey: 'type', render: (p) => p.type?.name || dash, edit: { field: 'placeTypeId', type: 'ref', criterion: 'type' } },
    { key: 'parent', label: 'Lieu parent', sortKey: 'parent', render: (p) => p.parent?.name || dash, edit: { field: 'parentId', type: 'ref', criterion: 'parent' } },
    {
      key: 'natives', label: 'Originaires', sortKey: 'natives', sortValue: (p) => nativeCount(p),
      render: (p) => {
        const count = nativeCount(p);
        return count > 0 ? (
          <span className={styles.nativesCell}>
            <AvatarStack members={natives(p, 3)} total={count} className={styles.rowStack} />
            {plural(count, 'personnage')}
          </span>
        ) : (
          dash
        );
      },
    },
    presentOf && {
      key: 'present', label: 'Présents',
      sortValue: (p) => presentOf(p).length || null,
      groupValues: (p) => presentOf(p).map((c) => ({ value: c.id, label: characterName(c) })),
      render: (p) => {
        const present = presentOf(p);
        return present.length > 0 ? (
          <span className={styles.nativesCell} title={presentTitle(present)}>
            <AvatarStack members={present.slice(0, 3)} total={present.length} className={styles.rowStack} />
            {present.length === 1 ? characterName(present[0]) : plural(present.length, 'personnage')}
          </span>
        ) : (
          dash
        );
      },
    },
    showGroups && {
      key: 'groups', label: 'Contrôlé par', criterion: 'group', sortValue: (p) => namesOf(p.controllingGroups),
      render: (p) => (p.controllingGroups?.length ? p.controllingGroups.map((g) => g.name).join(', ') : dash),
    },
  ].filter(Boolean);

// ---------------------------------------------------------------------------

/** Arborescence des lieux (voir EntityTree). */
export const PlaceTree = ({ places, linkTo, presentOf = nobody }) => (
  <EntityTree
    items={places}
    linkTo={linkTo}
    image={placeImage}
    // Type, et personnages présents (module Roleplay)
    subtitle={(p) => [p.type?.name, presentOf(p).length > 0 && plural(presentOf(p).length, 'présent')].filter(Boolean).join(' · ')}
    childNoun={['sous-lieu', 'sous-lieux']}
    members={(p) => natives(p, 3)}
    memberCount={nativeCount}
  />
);
