import { IMG, uploadUrl } from '@/api/client';
import { Link } from 'react-router';
import { characterName } from '@/config/characters';
import { Badge } from '@/components/ui/Badge';
import { ReferenceBadge } from '@/components/entity/ReferenceBadge';
import { entityColorVars } from '@/theme/universeTheme';
import { CharacterAvatar } from './CharacterAvatar';
import { NameCell, dash } from '@/components/entity/EntityTable';
import list from '@/components/entity/ListViews.module.scss';
import styles from './CharacterViews.module.scss';
import { namesOf } from '@/components/entity/columnSorts';
import { isFormer } from '@/config/groups';
import { cx } from '@/components/ui/cx';

/** Étiquettes d'un personnage : statut, genre, alignement, rang (+ groupes / espèces si modules actifs). */
function CharacterBadges({ character, show }) {
  const c = character;
  return (
    <div className={styles.badges}>
      {c.statuses && <Badge color={c.statuses.color}>{c.statuses.name}</Badge>}
      {c.genders && <Badge color={c.genders.color}>{c.genders.name}</Badge>}
      <ReferenceBadge item={c.alignments} />
      {show.ranks && <ReferenceBadge item={c.power_ranks} />}
      {show.groups && c.groups?.map((g) => <Badge key={`g${g.id}`} color="var(--secondary)">{g.name}</Badge>)}
      {show.species && c.species?.map((s) => <Badge key={`s${s.id}`} color="var(--tertiary)">{s.name}</Badge>)}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Galerie façon carte à collectionner : illustration pleine carte, nom en haut, titre en bas. */
export function CharacterGallery({ characters, linkTo }) {
  return (
    <ul className={styles.gallery}>
      {characters.map((c) => (
        <li key={c.id}>
          <Link to={linkTo(c)} className={styles.tcg} style={entityColorVars(c.colors)}>
            {/* Carte en hauteur, image en cover : vignette de 360 px de haut */}
            <CharacterAvatar character={c} src={c.avatar?.startsWith('/uploads/') ? `${uploadUrl(c.avatar)}?w=288&h=360` : undefined} className={styles.tcgAvatar} />
            <span className={styles.tcgName}>{characterName(c)}</span>
            {c.title && <span className={styles.tcgTitle}>{c.title}</span>}
            <span className={styles.tcgShine} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------

export function CharacterCards({ characters, linkTo, show }) {
  return (
    <ul className={styles.cards}>
      {characters.map((c) => (
        <li key={c.id}>
          <Link to={linkTo(c)} className={styles.card} style={entityColorVars(c.colors)}>
            <CharacterAvatar character={c} className={styles.cardAvatar} />
            <span className={styles.cardBody}>
              <span className={styles.cardHeading}>
                <span className={styles.cardName}>{characterName(c)}</span>
                {c.age != null && c.age > 0 && <span className={styles.cardAge}>{c.age} ans</span>}
              </span>
              {c.title && <span className={styles.cardTitle}>{c.title}</span>}
              <CharacterBadges character={c} show={show} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------

/**
 * Colonnes du tableau des personnages (voir EntityTable).
 * `show` : modules actifs ({ ranks, groups, species }).
 */
export const characterColumns = ({ linkTo, show }) =>
  [
    {
      key: 'name', label: 'Personnage', sortKey: 'name', required: true, text: characterName,
      render: (c) => <NameCell to={linkTo(c)} visual={<CharacterAvatar character={c} round className={list.rowAvatar} />}>{characterName(c)}</NameCell>,
    },
    { key: 'title', label: 'Titre', sortValue: (c) => c.title, render: (c) => c.title || dash, edit: { field: 'title', type: 'text' } },
    { key: 'age', label: 'Âge', sortKey: 'age', sortValue: (c) => (c.age > 0 ? c.age : null), render: (c) => (c.age != null && c.age > 0 ? c.age : dash), edit: { field: 'age', type: 'number', min: 0 } },
    {
      key: 'gender', label: 'Genre', sortKey: 'gender',
      render: (c) => (c.genders ? <Badge color={c.genders.color}>{c.genders.name}</Badge> : dash),
      edit: { field: 'sexe_id', type: 'ref', criterion: 'gender' },
    },
    {
      key: 'status', label: 'Statut', sortKey: 'status',
      render: (c) => (c.statuses ? <Badge color={c.statuses.color}>{c.statuses.name}</Badge> : dash),
      edit: { field: 'statut_id', type: 'ref', criterion: 'status' },
    },
    {
      key: 'alignment', label: 'Alignement', sortKey: 'alignment',
      render: (c) => (c.alignments ? <ReferenceBadge item={c.alignments} /> : dash),
      edit: { field: 'alignment_id', type: 'ref', criterion: 'alignment' },
    },
    show.ranks && {
      key: 'rank', label: 'Rang', sortKey: 'rank',
      render: (c) => (c.power_ranks ? <ReferenceBadge item={c.power_ranks} /> : dash),
      edit: { field: 'rank_id', type: 'ref', criterion: 'rank' },
    },
    show.groups && {
      key: 'groups', label: 'Groupes', className: styles.badgeCell, criterion: 'group', sortValue: (c) => namesOf(c.groups),
      render: (c) => (c.groups?.length ? (
        <span className={styles.badges}>
          {[...c.groups].sort((a, b) => isFormer(a) - isFormer(b)).map((g) => (
            <Badge key={g.id} color="var(--secondary)" className={cx(isFormer(g) && styles.formerBadge)} title={isFormer(g) ? `Ancien membre de ${g.name}` : undefined}>{g.name}</Badge>
          ))}
        </span>
      ) : dash),
    },
    show.species && {
      key: 'species', label: 'Espèces', className: styles.badgeCell, criterion: 'species', sortValue: (c) => namesOf(c.species),
      render: (c) => (c.species?.length ? <span className={styles.badges}>{c.species.map((s) => <Badge key={s.id} color="var(--tertiary)">{s.name}</Badge>)}</span> : dash),
    },
  ].filter(Boolean);
