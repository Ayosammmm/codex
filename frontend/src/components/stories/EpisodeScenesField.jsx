import { Link } from 'react-router';
import { ArrowDown, ArrowUp, ExternalLink, Trash2 } from '@/components/ui/icons';
import { Button } from '@/components/ui/Button';
import { Combobox } from '@/components/ui/Combobox';
import { universePath } from '@/utils/universe';
import styles from './EpisodesField.module.scss';

/**
 * Scènes de roleplay d'un épisode, dans l'ordre où elles apparaissent sur sa fiche (et se lisent dans l'histoire) :
 * `value` : ids des scènes ; `scenes` : toutes les scènes de l'univers ; `placeNames` : Map id → nom du lieu.
 */
export function EpisodeScenesField({ universe, value, onChange, scenes, placeNames, id }) {
  const scenesById = new Map(scenes.map((s) => [s.id, s]));
  const move = (index, delta) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };
  const remove = (sceneId) => onChange(value.filter((v) => v !== sceneId));
  const linked = new Set(value);
  const options = scenes.filter((s) => !linked.has(s.id)).map((s) => ({ value: s.id, label: s.title, description: placeNames.get(s.placeId) }));

  return (
    <div className={styles.root}>
      {value.length > 0 && (
        <ol className={styles.list}>
          {value.map((sceneId, i) => {
            const scene = scenesById.get(sceneId);
            const title = scene?.title || 'Scène introuvable';
            return (
              <li key={sceneId} className={styles.row}>
                <span className={styles.number}>{i + 1}</span>
                <span className={styles.title}>
                  <span className={styles.sceneTitle}>{title}</span>
                  {scene && placeNames.get(scene.placeId) && <span className={styles.scenePlace}>{placeNames.get(scene.placeId)}</span>}
                </span>
                <span className={styles.tools}>
                  <Button variant="ghost" size="sm" iconOnly icon={ArrowUp} aria-label={`Monter « ${title} »`} disabled={i === 0} onClick={() => move(i, -1)} />
                  <Button variant="ghost" size="sm" iconOnly icon={ArrowDown} aria-label={`Descendre « ${title} »`} disabled={i === value.length - 1} onClick={() => move(i, 1)} />
                  {scene && (
                    <Button
                      as={Link}
                      to={universePath(universe, `roleplay/scenes/${sceneId}`)}
                      variant="ghost"
                      size="sm"
                      iconOnly
                      icon={ExternalLink}
                      aria-label={`Ouvrir « ${title} »`}
                      title="Ouvrir la scène"
                    />
                  )}
                  <Button variant="danger-ghost" size="sm" iconOnly icon={Trash2} aria-label={`Retirer « ${title} » de l’épisode`} title="Retirer de l’épisode" onClick={() => remove(sceneId)} />
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <Combobox
        id={id}
        options={options}
        value={null}
        onChange={(sceneId) => sceneId && onChange([...value, sceneId])}
        placeholder="Lier une scène…"
        emptyText="Aucune autre scène"
        aria-label="Lier une scène"
      />
    </div>
  );
}
