import { useMemo, useState } from 'react';
import { characterName } from '@/config/characters';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { KINSHIPS, inferKinships, kinshipGraph } from '@/utils/family';
import { CharacterAvatar } from './CharacterAvatar';
import styles from './FamilyDialog.module.scss';

const NONE = 'none';
const OPTIONS = [...KINSHIPS.map((k) => ({ value: k.key, label: k.label })), { value: NONE, label: 'Aucun lien' }];

/**
 * À l'enregistrement d'un personnage qui porte le nom de famille d'autres personnages : l'inclure à leur famille ?
 * 1. Question (oui / non) ; 2. liens de parenté avec chacun, les autres liens étant déduits des relations déjà
 *    enregistrées (l'épouse de son père est sa mère, les autres enfants de son père ses frères et sœurs…).
 * - `candidates` : personnages du même nom ; `characters` : tous les personnages (avec leurs relations)
 * - `exclude`    : ids à ne pas proposer (le personnage lui-même, ceux auxquels il est déjà lié)
 * - `onConfirm(Map(id → genre))` : liens choisis ou déduits ; `onSkip()` : enregistrer sans famille
 */
export function FamilyDialog({ open, selfName, familyName, candidates, characters, exclude, onConfirm, onSkip, onClose, saving = false }) {
  const [step, setStep] = useState('ask');
  const [chosen, setChosen] = useState(() => new Map()); // id → genre choisi (NONE : aucun lien)
  const graph = useMemo(() => kinshipGraph(characters), [characters]);
  const byId = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters]);

  const linked = useMemo(() => new Map([...chosen].filter(([, k]) => k !== NONE)), [chosen]);
  const inferred = useMemo(() => inferKinships(linked, graph, new Set([...exclude, ...chosen.keys()])), [linked, graph, exclude, chosen]);
  // Personnages du même nom, puis ceux qu'on déduit (même s'ils portent un autre nom : la mère, un conjoint…)
  const rows = [...candidates.map((c) => c.id), ...[...inferred.keys()].filter((id) => !candidates.some((c) => c.id === id))];
  const kindOf = (id) => chosen.get(id) ?? inferred.get(id)?.kind ?? '';
  const result = new Map(rows.map((id) => [id, kindOf(id)]).filter(([, k]) => k && k !== NONE));
  const names = candidates.map(characterName);

  const close = () => {
    setStep('ask');
    setChosen(new Map());
    onClose();
  };

  if (step === 'ask') {
    return (
      <Dialog
        open={open}
        onClose={close}
        dismissible={!saving}
        size="sm"
        title={`Famille ${familyName} ?`}
        description={`${names.length > 1 ? `${names.length} personnages portent` : `${names[0]} porte`} aussi le nom « ${familyName} ». Inclure ${selfName} à cette famille ?`}
        footer={
          <>
            <Button variant="ghost" onClick={onSkip} loading={saving}>Non, enregistrer</Button>
            <Button variant="primary" onClick={() => setStep('links')} disabled={saving}>Oui, définir les liens</Button>
          </>
        }
      >
        <ul className={styles.faces}>
          {candidates.map((c) => (
            <li key={c.id}>
              <CharacterAvatar character={c} round className={styles.avatar} />
              <span>{characterName(c)}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!saving}
      title={`Famille ${familyName}`}
      description={`Qui est qui pour ${selfName} ? Les liens qui en découlent sont remplis d’eux-mêmes, d’après les relations déjà enregistrées : à vérifier.`}
      footer={
        <>
          <Button variant="ghost" onClick={() => setStep('ask')} disabled={saving}>Retour</Button>
          <Button variant="primary" onClick={() => onConfirm(result)} loading={saving}>
            {result.size ? `Ajouter ${result.size > 1 ? `${result.size} relations` : 'la relation'} et enregistrer` : 'Enregistrer sans lien'}
          </Button>
        </>
      }
    >
      <ul className={styles.rows}>
        {rows.map((id) => {
          const c = byId.get(id);
          const deduced = !chosen.has(id) && inferred.get(id);
          return (
            <li key={id} className={styles.row}>
              <CharacterAvatar character={c} round className={styles.avatar} />
              <div className={styles.who}>
                <strong>{characterName(c)}</strong>
                {deduced && (
                  <span className={styles.via}>
                    Déduit, par {characterName(byId.get(deduced.via))}
                  </span>
                )}
              </div>
              <Select
                compact
                className={styles.kind}
                options={OPTIONS}
                placeholder="Choisir…"
                value={kindOf(id)}
                onChange={(kind) =>
                  setChosen((map) => {
                    const next = new Map(map);
                    if (kind) next.set(id, kind);
                    else next.delete(id);
                    return next;
                  })
                }
                aria-label={`Lien de ${characterName(c)} avec ${selfName}`}
              />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
