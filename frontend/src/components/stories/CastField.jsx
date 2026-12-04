import { characterName } from '@/config/characters';
import { EPISODE_ROLES } from '@/config/stories';
import { Select } from '@/components/ui/Select';
import { CharacterAvatar } from '@/components/characters/CharacterAvatar';
import styles from '@/components/groups/MembersField.module.scss';

const ROLE_OPTIONS = EPISODE_ROLES.map((r) => ({ value: r.value, label: r.label }));

/**
 * Personnages d'un épisode : [{ characterId, role }], réunis automatiquement depuis son contenu (personnages qui
 * apparaissent dans ses scènes ou son récit). On n'y règle que la place de chacun : principal, secondaire ou spectateur.
 * `onRoleChange(characterId, role)` ; `emptyText` : affiché sans personnage.
 */
export function CastField({ value, onRoleChange, charactersById, emptyText }) {
  const counts = EPISODE_ROLES.map((r) => ({ ...r, count: value.filter((m) => m.role === r.value).length })).filter((r) => r.count);

  if (value.length === 0) return <p className={styles.empty}>{emptyText}</p>;
  return (
    <div className={styles.root}>
      <p className={styles.summary}>{counts.map((r) => `${r.label} : ${r.count}`).join(' · ')}</p>
      <ul className={styles.list}>
        {value.map((m) => {
          const character = charactersById.get(m.characterId);
          const name = character ? characterName(character) : 'Personnage introuvable';
          return (
            <li key={m.characterId} className={styles.row}>
              <CharacterAvatar character={character} round className={styles.avatar} />
              <span className={styles.text}>
                <span className={styles.name}>{name}</span>
                {character?.title && <span className={styles.title}>{character.title}</span>}
              </span>
              <Select
                compact
                options={ROLE_OPTIONS}
                value={m.role}
                onChange={(role) => onRoleChange(m.characterId, role)}
                aria-label={`Place de ${name} dans l’épisode`}
                className={styles.role}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
