import { Link } from 'react-router';
import { ArrowLeft, ArrowRight, MapPin, Play } from '@/components/ui/icons';
import { useEpisodeMessages } from '@/api/messages';
import { useEpisodeScenes } from '@/api/roleplay';
import { Button } from '@/components/ui/Button';
import { readingHref } from './storyReading';
import { characterName } from '@/config/characters';
import { importanceColor } from '@/config/events';
import { EPISODE_ROLES, episodeContentMode, episodeRole } from '@/config/stories';
import { Badge } from '@/components/ui/Badge';
import { CharacterChip } from '@/components/characters/CharacterChip';
import { SheetSection } from '@/components/entity/SheetSection';
import { RichText } from '@/components/ui/RichText';
import { plainText, universePath } from '@/utils/universe';
import styles from './EpisodeSheet.module.scss';
import { EpisodeScenesSection } from '@/components/roleplay/RoleplaySections';
import { EpisodeNarrative } from './EpisodeNarrative';

/**
 * « Commencer l'épisode » : son récit en visual novel, ou sa première scène de roleplay (lue dans l'histoire, pour
 * enchaîner sur la suite). Rien tant que l'épisode n'a rien à lire.
 * `contentMode` : 'narrative', 'scenes' ou null (épisode d'avant ce choix : le récit, sinon les scènes).
 */
function StartEpisodeButton({ universe, story, episode, contentMode }) {
  const { data: narrative } = useEpisodeMessages(episode.id, { enabled: contentMode !== 'scenes' });
  const { data: scenes } = useEpisodeScenes(episode.id, { enabled: contentMode !== 'narrative' });
  const written = contentMode !== 'scenes' && (narrative?.messages || []).some((m) => !m.isHrp);
  const firstScene = contentMode !== 'narrative' ? scenes?.find((s) => s.messageCount > 0) : null;
  const href = written
    ? readingHref(universe, story.id, { kind: 'episode', id: episode.id })
    : firstScene
      ? readingHref(universe, story.id, { kind: 'scene', id: firstScene.id })
      : null;
  if (!href) return null;
  return (
    <Button as={Link} to={href} variant="primary" icon={Play}>
      Lire l’épisode
    </Button>
  );
}

/**
 * Fiche d'un épisode : sa place dans l'histoire, le récit (en messages) ou les scènes de roleplay,
 * suivis de la navigation vers les épisodes voisins, puis les personnages par rôle, les lieux et les événements (module actif).
 * - `episodes` : épisodes de l'histoire dans l'ordre (pour le numéro et la navigation)
 */
export function EpisodeSheet({ universe, story, episode: ep, episodes, modules, actions }) {
  const index = episodes.findIndex((e) => e.id === ep.id);
  const prev = index > 0 ? episodes[index - 1] : null;
  const next = index >= 0 && index < episodes.length - 1 ? episodes[index + 1] : null;
  const path = (e) => universePath(universe, `histoires/${story.id}/episodes/${e.id}`);
  const characters = [...(ep.characters || [])].sort((a, b) => characterName(a).localeCompare(characterName(b), 'fr'));
  const events = modules.events ? [...(ep.events || [])].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9)) : [];
  // Contenu : récit écrit ou scènes de roleplay (null : épisode d'avant ce choix, l'un et l'autre)
  const contentMode = episodeContentMode(ep, { roleplay: modules.roleplay });

  return (
    <article className={styles.sheet}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <p className={styles.kicker}>
            {index >= 0 && <span className={styles.number}>Épisode {index + 1}</span>}
            <Link to={universePath(universe, `histoires/${story.id}`)}>{story.name}</Link>
          </p>
          <h1 className={styles.title}>{ep.title}</h1>
        </div>
        <div className={styles.actions}>
          <StartEpisodeButton universe={universe} story={story} episode={ep} contentMode={contentMode} />
          {actions}
        </div>
      </header>

      {plainText(ep.description) && (
        <SheetSection id="presentation">
          <RichText html={ep.description} />
        </SheetSection>
      )}

      {/* Récit en messages (lecture en fil ou en visual novel), sauf si l'épisode est fait de scènes de roleplay */}
      {contentMode !== 'scenes' && (
        <EpisodeNarrative universe={universe} story={story} episode={ep} episodes={episodes} soundOn={modules.sound} roleplayOn={modules.roleplay}>
          <p className={styles.note}>Le récit de cet épisode n’est pas encore écrit.</p>
        </EpisodeNarrative>
      )}
      {/* Scènes de roleplay, avant les personnages (épisode d'avant le choix du contenu : sous son récit) */}
      {contentMode === 'scenes' && <EpisodeScenesSection universe={universe} episode={ep} story={story} empty={<p className={styles.note}>Aucune scène de roleplay n’est encore liée à cet épisode.</p>} />}
      {contentMode === null && <EpisodeScenesSection universe={universe} episode={ep} story={story} />}

      {/* Épisodes voisins : juste après le contenu, avant les personnages */}
      {(prev || next) && (
        <nav aria-label="Épisodes voisins" className={styles.pager}>
          {prev ? (
            <Link to={path(prev)} className={styles.pagerLink}>
              <ArrowLeft aria-hidden />
              <span>
                <span className={styles.pagerLabel}>Épisode précédent</span>
                <span className={styles.pagerTitle}>{prev.title}</span>
              </span>
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link to={path(next)} className={`${styles.pagerLink} ${styles.pagerNext}`}>
              <span>
                <span className={styles.pagerLabel}>Épisode suivant</span>
                <span className={styles.pagerTitle}>{next.title}</span>
              </span>
              <ArrowRight aria-hidden />
            </Link>
          )}
        </nav>
      )}

      {characters.length > 0 && (
        <SheetSection id="personnages" title="Personnages">
          {EPISODE_ROLES.map((role) => {
            const people = characters.filter((c) => episodeRole(c) === role.value);
            if (!people.length) return null;
            return (
              <div key={role.value} className={styles.group}>
                <p className={styles.groupLabel}>
                  {role.plural} <span>{people.length}</span>
                </p>
                <ul className={styles.cast}>
                  {people.map((c) => (
                    <li key={c.id}>
                      <CharacterChip universe={universe} character={c} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </SheetSection>
      )}

      {ep.places?.length > 0 && (
        <SheetSection id="lieux" title="Lieux">
          <ul className={styles.chips}>
            {ep.places.map((p) => (
              <li key={p.id}>
                <Link to={universePath(universe, `lieux/${p.id}`)} className={styles.chip}>
                  <MapPin aria-hidden /> {p.name}
                </Link>
              </li>
            ))}
          </ul>
        </SheetSection>
      )}

      {events.length > 0 && (
        <SheetSection id="evenements" title="Événements">
          <ul className={styles.events}>
            {events.map((ev) => (
              <li key={ev.id}>
                <Link to={universePath(universe, `evenemens/${ev.id}`)} className={styles.event} style={{ '--tone': importanceColor(ev.importance) || 'var(--border-strong)' }}>
                  <span className={styles.eventName}>{ev.name}</span>
                  <span className={styles.eventMeta}>t
                    {ev.date && <span>{ev.date}</span>}
                    {ev.importance && <Badge color={importanceColor(ev.importance)}>{ev.importance}</Badge>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </SheetSection>
      )}
    </article>
  );
}
