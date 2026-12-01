import { useState } from 'react';
import { ArrowDown, ArrowUp, Check } from '@/components/ui/icons';
import { characterName } from '@/config/characters';
import { Button } from '@/components/ui/Button';
import { MessageComposer } from './MessageComposer';
import { messageSpeakers } from './unknownSpeakers';
import styles from './Messages.module.scss';

/**
 * Insertion de messages avant / après un message existant, commune aux récits d'épisodes, aux fils et aux scènes
 * du roleplay. Une saisie s'ouvre à côté du message choisi ; la suite s'écrit à la suite des messages insérés,
 * jusqu'à « Terminer ».
 * - `charactersById` : nom de l'auteur du message de référence ;
 * - `composerProps` : props du MessageComposer (personnages, storageKey…), sans `onSend` ;
 * - `onSend(sent, { after } | { before })` : envoi, renvoie la promesse des messages créés.
 * Renvoie { active, props(message) } : `props(message)` donne `extraActions` (boutons ↑ ↓), `before` et `after`
 * (saisie ouverte) à passer au composant Message. `enabled` faux : rien (lecture seule, mode « scènes »…).
 */
export function useMessageInsertion({ charactersById, composerProps, onSend, enabled = true }) {
  // Point d'insertion : { id, where: 'before' | 'after' } (saisie affichée à côté de ce message), ou null
  const [insertion, setInsertion] = useState(null);
  const active = enabled ? insertion : null;

  const composer = (m) => {
    const author = messageSpeakers(charactersById, m).map(characterName).join(' & ') || 'la narration';
    return (
      <div className={styles.insertion}>
        <div className={styles.insertionHead}>
          <span>
            {active.where === 'before' ? 'Insérer avant' : 'Insérer après'} le message de {author}
          </span>
          <Button size="sm" variant="ghost" icon={Check} onClick={() => setInsertion(null)}>
            Terminer
          </Button>
        </div>
        <MessageComposer
          key={`${active.where}-${m.id}`}
          {...composerProps}
          onSend={(sent) =>
            onSend(sent, { [active.where]: active.id }).then((created) => {
              // « Après » : les messages suivants vont après le dernier inséré ; « avant » : toujours juste avant ce message
              if (active.where === 'after' && created?.length) setInsertion({ id: created[created.length - 1].id, where: 'after' });
              return created;
            })
          }
        />
      </div>
    );
  };

  const props = (m) => {
    if (!enabled) return {};
    return {
      extraActions: (
        <>
          <button type="button" onClick={() => setInsertion({ id: m.id, where: 'before' })} aria-label="Insérer un message avant" title="Insérer avant">
            <ArrowUp aria-hidden />
          </button>
          <button type="button" onClick={() => setInsertion({ id: m.id, where: 'after' })} aria-label="Insérer un message après" title="Insérer après">
            <ArrowDown aria-hidden />
          </button>
        </>
      ),
      before: active?.where === 'before' && active.id === m.id ? composer(m) : null,
      after: active?.where === 'after' && active.id === m.id ? composer(m) : null,
    };
  };

  return { active, props, close: () => setInsertion(null) };
}
