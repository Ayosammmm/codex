import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { EyeOff, Play } from '@/components/ui/icons';
import { useEntityList } from '@/api/queries';
import { useEpisodeMessageMutations, useEpisodeMessages } from '@/api/messages';
import { characterName } from '@/config/characters';
import { episodeBackdrop } from '@/config/stories';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { Message } from '@/components/messages/Message';
import { MessageComposer } from '@/components/messages/MessageComposer';
import { MessageVisualNovel } from '@/components/messages/MessageVisualNovel';
import { useMessageInsertion } from '@/components/messages/useMessageInsertion';
import { continuesMessage } from '@/components/messages/markup';
import messageStyles from '@/components/messages/Messages.module.scss';
import { universePath } from '@/utils/universe';
import sheet from '@/components/entity/SheetSection.module.scss';
import { cx } from '@/components/ui/cx';
import styles from './EpisodeNarrative.module.scss';
import { STORY_READING_LABELS, readingHref, readingTarget, useStoryReadingEntries } from './storyReading';

/*
 * Récit d'un épisode, en messages (système commun avec le roleplay : components/messages, api/messages.js).
 * Il se lit sur la fiche de l'épisode, en fil ou en visual novel, que le module Roleplay soit actif ou non,
 * et s'écrit dans l'édition de l'épisode.
 */

const EPISODE_LABELS = { previous: 'Épisode précédent', next: 'Épisode suivant', end: 'Fin de l’épisode' };

const useCharactersById = (universeId) => {
  const { data: characters = [] } = useEntityList('characters', universeId);
  return { characters, charactersById: useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]) };
};

/** Messages à la suite (`manage(message)` : props de modification, ou rien en lecture). */
function MessageList({ universe, messages, charactersById, hideHrp, manage }) {
  const visible = hideHrp ? messages.filter((m) => !m.isHrp) : messages;
  return visible.map((m, i) => (
    <Message
      key={m.id}
      universe={universe}
      message={m}
      charactersById={charactersById}
      hideHrp={hideHrp}
      continued={continuesMessage(visible[i - 1], m)}
      {...manage?.(m)}
    />
  ));
}

/**
 * Fiche épisode : le récit en messages, avec la lecture en visual novel (`?vue=vn`), qui enchaîne sur les épisodes
 * voisins de l'histoire. `episodes` : épisodes de l'histoire dans l'ordre. Rien si le récit n'a aucun message.
 */
export function EpisodeNarrative({ universe, story, episode, episodes, soundOn, roleplayOn = false, children }) {
  const { data, isPending } = useEpisodeMessages(episode.id);
  // Suite de la lecture : ordre de lecture de l'histoire (scènes et épisodes à récit écrit)
  const reading = useStoryReadingEntries(story.id, { roleplay: roleplayOn });
  const { charactersById } = useCharactersById(universe.id);
  const [hideHrp, setHideHrp] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const messages = data?.messages || [];
  const readable = messages.some((m) => !m.isHrp);
  const visualNovel = searchParams.get('vue') === 'vn' && readable;
  const setVisualNovel = (on) =>
    setSearchParams((params) => {
      if (on) params.set('vue', 'vn');
      else params.delete('vue');
      return params;
    });

  if (isPending) return <Spinner label="Chargement du récit…" />;
  if (!messages.length) return children ?? null;

  // Lectures voisines : dans l'ordre de lecture de l'histoire (une scène peut précéder ou suivre l'épisode) ;
  // tant qu'il charge, ou si l'épisode n'y est pas, les épisodes voisins
  const readingIndex = reading ? reading.findIndex((e) => e.kind === 'episode' && e.episodeId === episode.id) : -1;
  const index = episodes.findIndex((e) => e.id === episode.id);
  const neighbour = (e) => e && { href: `${universePath(universe, `histoires/${story.id}/episodes/${e.id}`)}?vue=vn`, title: e.title };
  const fromReading = (entry) => {
    const target = readingTarget(entry);
    return target && { href: readingHref(universe, story.id, target), title: target.title };
  };
  const previous = readingIndex >= 0 ? fromReading(reading[readingIndex - 1]) : index > 0 ? neighbour(episodes[index - 1]) : null;
  const next = readingIndex >= 0 ? fromReading(reading[readingIndex + 1]) : index >= 0 ? neighbour(episodes[index + 1]) : null;
  const backdrop = episodeBackdrop(episode, story);

  return (
    <section id="recit" aria-labelledby="recit-title" className={styles.narrative}>
      <div className={styles.head}>
        <h2 id="recit-title" className={cx(sheet.sectionTitle, styles.title)}>Récit</h2>
        <div className={styles.tools}>
          {messages.some((m) => m.isHrp) && (
            <Button size="sm" variant={hideHrp ? 'primary' : 'secondary'} icon={EyeOff} aria-pressed={hideHrp} onClick={() => setHideHrp((v) => !v)}>
              {hideHrp ? 'HRP masqué' : 'Masquer le HRP'}
            </Button>
          )}
          <Button size="sm" variant="primary" icon={Play} disabled={!readable} onClick={() => setVisualNovel(true)}>
            Visual novel
          </Button>
        </div>
      </div>
      <div className={messageStyles.reading}>
        <MessageList universe={universe} messages={messages} charactersById={charactersById} hideHrp={hideHrp} />
      </div>

      {visualNovel && (
        <MessageVisualNovel
          key={episode.id}
          title={episode.title}
          messages={messages}
          effectsBefore={data.effectsBefore}
          backdrop={{ image: backdrop.background, color: backdrop.backgroundColor }}
          ambience={null}
          charactersById={charactersById}
          soundOn={soundOn}
          previous={previous}
          next={next}
          labels={readingIndex >= 0 ? { ...EPISODE_LABELS, ...STORY_READING_LABELS } : EPISODE_LABELS}
          onClose={() => setVisualNovel(false)}
        />
      )}
    </section>
  );
}

/**
 * Édition d'un épisode : écriture du récit, message par message, au nom de n'importe quel personnage de l'univers
 * (ceux de l'épisode en premier). Les messages sont enregistrés à l'envoi, indépendamment du formulaire.
 * Sans titre : à placer dans une section du formulaire.
 * `castIds` : personnages de l'épisode.
 */
export function EpisodeNarrativeEditor({ universe, episode, castIds = [], soundOn }) {
  const toast = useToast();
  const { data, isPending } = useEpisodeMessages(episode.id);
  const { characters, charactersById } = useCharactersById(universe.id);
  const mutations = useEpisodeMessageMutations(episode.id);
  const playable = useMemo(() => {
    const cast = new Set(castIds);
    return [...characters].sort((a, b) => Number(cast.has(b.id)) - Number(cast.has(a.id)) || characterName(a).localeCompare(characterName(b), 'fr'));
  }, [characters, castIds]);
  const messages = data?.messages || [];
  const send = (sent, position) =>
    mutations.createMany.mutateAsync({ ...sent, ...position }).catch((err) => {
      toast.error(err.message);
      throw err;
    });
  const composerProps = {
    characters: playable,
    storageKey: `codex.messageSpeakers.episode.${episode.id}`,
    onError: toast.error,
    sending: mutations.createMany.isPending,
    soundEnabled: soundOn,
  };
  // Insertion avant / après un message (commune avec le roleplay : useMessageInsertion)
  const insertion = useMessageInsertion({ charactersById, composerProps, onSend: send });

  return (
    <div className={styles.editor}>
      <div className={messageStyles.reading}>
        {isPending ? (
          <Spinner label="Chargement du récit…" />
        ) : messages.length === 0 ? (
          <p className={messageStyles.empty}>Aucun message pour l’instant.</p>
        ) : (
          <MessageList
            universe={universe}
            messages={messages}
            charactersById={charactersById}
            hideHrp={false}
            manage={(m) => ({
              // Qui peut modifier l'épisode gère tout son récit (vérifié aussi par le serveur)
              canManage: true,
              soundEnabled: soundOn,
              ...insertion.props(m),
              onSave: (data) => mutations.update.mutateAsync({ id: m.id, data }).catch((err) => toast.error(err.message)),
              onDelete: () => {
                if (window.confirm('Supprimer ce message du récit ?')) mutations.remove.mutate(m.id, { onError: (err) => toast.error(err.message) });
              },
            })}
          />
        )}
      </div>
      <div className={messageStyles.sceneComposer}>
        {/* À la fin du récit */}
        <MessageComposer key={episode.id} {...composerProps} onSend={(sent) => send(sent)} />
      </div>
    </div>
  );
}
