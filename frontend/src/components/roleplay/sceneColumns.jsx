import { CharacterAvatar } from '@/components/characters/CharacterAvatar';
import { NameCell, dash } from '@/components/entity/EntityTable';
import { universePath } from '@/utils/universe';
import { formatRpDate } from '@/components/messages/markup';
import styles from '@/components/messages/Messages.module.scss';

const DATE = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

/** Date courte ; date et heure au survol. */
function shortDate(value) {
  const t = value ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? dash : <time dateTime={new Date(t).toISOString()} title={DATE_TIME.format(t)}>{DATE.format(t)}</time>;
}

/**
 * Colonnes de la vue tableau des scènes (EntityTable). Triables : création (`creation`) et
 * période des messages (`messages`, par le premier message).
 */
export function sceneColumns({ universe, placesById, charactersById, showEpisodes }) {
  return [
    {
      key: 'title',
      label: 'Scène',
      required: true,
      text: (s) => s.title,
      render: (s) => (
        <NameCell to={universePath(universe, `roleplay/scenes/${s.id}`)}>
          {s.title}
          {s.standalone && <span className={styles.sceneTag}>Hors roleplay</span>}
        </NameCell>
      ),
    },
    { key: 'place', label: 'Lieu', render: (s) => placesById.get(s.placeId)?.name || dash },
    {
      key: 'characters',
      label: 'Personnages',
      render: (s) => {
        const characters = s.characterIds.map((id) => charactersById.get(id)).filter(Boolean);
        return characters.length ? (
          <span className={styles.miniAvatars} title={characters.map((c) => c.firstname || c.name).join(', ')}>
            {characters.slice(0, 6).map((c) => <CharacterAvatar key={c.id} character={c} round />)}
          </span>
        ) : dash;
      },
    },
    { key: 'count', label: 'Messages', render: (s) => s.messageCount },
    {
      key: 'period',
      label: 'Période des messages',
      sortKey: 'messages',
      render: (s) => (s.firstAt ? `${formatRpDate(s.firstAt)} → ${formatRpDate(s.lastAt)}` : dash),
    },
    showEpisodes && { key: 'episodes', label: 'Épisodes', render: (s) => s.episodeIds.length || dash },
    { key: 'createdAt', label: 'Créée le', sortKey: 'creation', render: (s) => shortDate(s.createdAt) },
  ].filter(Boolean);
}
