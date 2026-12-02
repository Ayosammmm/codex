import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ImageIcon, Upload, UserPlus } from '@/components/ui/icons';
import { useEntityList } from '@/api/queries';
import { importsApi } from '@/api/imports';
import { usePermissions } from '@/auth/auth';
import { getModulesState, isModuleEnabled } from '@/config/modules';
import { characterName } from '@/config/characters';
import { Button } from '@/components/ui/Button';
import { Combobox } from '@/components/ui/Combobox';
import { EmptyState } from '@/components/ui/Feedback';
import { Field, Input } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { normalizeText } from '@/components/entity/useListState';
import { useQuickCreate, useQuickCreateProps } from '@/components/entity/useQuickCreate';
import { formatRpDate } from '@/components/messages/markup';
import { UNKNOWN_SPEAKERS, speakerOf } from '@/components/messages/unknownSpeakers';
import { plural, universePath } from '@/utils/universe';
import page from '../Page.module.scss';
import styles from './DiscordImportPage.module.scss';

/*
 * Import de messages Discord (/import-discord, ouvert depuis la page cachée /devtools, super admins) : fichier JSON produit par le bot (discord-bot/, commandes
 * /codex-roleplay et /codex-story). Étapes :
 * 1. le fichier ;
 * 2. la destination : fil d'un lieu (scène facultative), ou nouvel épisode d'une histoire ;
 * 3. à qui correspond chaque intervenant : un personnage (existant ou créé ici), la narration, ou rien (ignoré) ;
 * 4. les messages à garder.
 * Les choix d'intervenants sont retenus par univers dans le navigateur, pour les imports suivants.
 */

const MODES = [
  { value: 'character', label: 'Personnage' },
  { value: 'unknown', label: 'Inconnu (/???)' },
  { value: 'narration', label: 'Narration (sans personnage)' },
  { value: 'ignore', label: 'Ne pas importer' },
];

// Inconnus proposés : « ??? », « ??? 2 »… (/???, /???2… dans le roleplay)
const UNKNOWN_OPTIONS = UNKNOWN_SPEAKERS.map((u) => ({ value: -u.id, label: characterName(u) }));

const memoryKey = (universeId) => `codex.discordImport.${universeId}`;
const loadMemory = (universeId) => {
  try {
    return JSON.parse(localStorage.getItem(memoryKey(universeId)) || '{}') || {};
  } catch {
    return {};
  }
};
const saveMemory = (universeId, mapping) => {
  try {
    localStorage.setItem(memoryKey(universeId), JSON.stringify({ ...loadMemory(universeId), ...mapping }));
  } catch {
    /* stockage indisponible : rien à retenir */
  }
};

/** Fichier du bot → données vérifiées, ou exception lisible. */
function parseExport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Ce fichier n’est pas un JSON valide.');
  }
  if (data?.codexImport !== 'discord' || !Array.isArray(data.messages) || !Array.isArray(data.speakers)) {
    throw new Error('Ce fichier ne vient pas du bot Discord de Codex (/codex-roleplay, /codex-story).');
  }
  return data;
}

/** Choix de départ d'un intervenant : retenu d'un import précédent, sinon un personnage du même nom, sinon personnage à choisir (bot) ou ignoré (compte). */
function initialMapping(speakers, characters, memory) {
  const byName = new Map();
  for (const c of characters) {
    for (const name of [characterName(c), c.firstname]) if (name) byName.set(normalizeText(name), c.id);
  }
  const ids = new Set(characters.map((c) => c.id));
  return Object.fromEntries(
    speakers.map((s) => {
      const remembered = memory[s.key];
      // Ancien format : inconnu choisi parmi les personnages (id négatif)
      if (remembered?.mode === 'character' && remembered.characterId < 0) return [s.key, { mode: 'unknown', slot: -remembered.characterId }];
      if (remembered && (remembered.mode !== 'character' || ids.has(remembered.characterId))) return [s.key, remembered];
      const match = byName.get(normalizeText(s.name));
      if (match) return [s.key, { mode: 'character', characterId: match }];
      return [s.key, s.webhook || s.bot ? { mode: 'character', characterId: null } : { mode: 'ignore', characterId: null }];
    }),
  );
}

export default function DiscordImportPage() {
  const { universe } = useOutletContext();
  const { canCreate } = usePermissions();
  const modules = getModulesState(universe);
  const kinds = [
    isModuleEnabled(modules, 'roleplay') && { value: 'roleplay', label: 'Fil d’un lieu (roleplay)' },
    isModuleEnabled(modules, 'stories') && { value: 'story', label: 'Épisode d’une histoire' },
  ].filter(Boolean);

  const [data, setData] = useState(null);
  const [fileError, setFileError] = useState(null);
  const inputRef = useRef(null);
  const { data: characters, isPending } = useEntityList('characters', universe.id);

  const readFile = async (file) => {
    if (!file) return;
    try {
      setData(parseExport(await file.text()));
      setFileError(null);
    } catch (error) {
      setData(null);
      setFileError(error.message);
    }
  };

  if (!canCreate || !kinds.length) {
    return (
      <main className={`${page.main} ${page.mainSpaced}`}>
        <EmptyState title="Import indisponible">
          {!canCreate ? 'L’import est réservé aux éditeurs et aux administrateurs.' : 'Activez le module Roleplay ou Histoires dans les paramètres de l’univers.'}
        </EmptyState>
      </main>
    );
  }

  return (
    <main className={`${page.main} ${page.mainSpaced}`}>
      <Link to="/devtools" className={page.backLink}>
        <ArrowLeft aria-hidden /> Outils de test
      </Link>
      <h1 className={page.title}>Importer depuis Discord</h1>
      <p className={page.lead}>
        Sur Discord, lancez <code>/codex-roleplay</code> ou <code>/codex-story</code> avec l’identifiant du premier et du dernier message,
        puis déposez ici le fichier renvoyé par le bot.
      </p>

      <div
        className={styles.drop}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          readFile(e.dataTransfer.files?.[0]);
        }}
      >
        <Upload aria-hidden />
        <span>{data ? `${data.source?.guild || 'Discord'} · #${data.source?.channel || '?'} — ${plural(data.messages.length, 'message')}` : 'Glissez le fichier JSON ici'}</span>
        <Button onClick={() => inputRef.current?.click()}>{data ? 'Changer de fichier' : 'Choisir un fichier'}</Button>
        <input ref={inputRef} type="file" accept=".json,application/json" hidden onChange={(e) => readFile(e.target.files?.[0])} />
        {fileError && <p className={styles.error}>{fileError}</p>}
      </div>

      {data && !isPending && (
        // Nouveau fichier : formulaire remis à zéro
        <ImportForm key={`${data.source?.channelId}-${data.source?.from}-${data.exportedAt}`} universe={universe} data={data} kinds={kinds} characters={characters || []} />
      )}
    </main>
  );
}

function ImportForm({ universe, data, kinds, characters }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data: places = [] } = useEntityList('places', universe.id);
  const { data: stories = [] } = useEntityList('stories', universe.id, { enabled: kinds.some((k) => k.value === 'story') });
  const createPlace = useQuickCreateProps('places');
  const createStory = useQuickCreateProps('stories');

  const [kind, setKind] = useState(kinds.some((k) => k.value === data.kind) ? data.kind : kinds[0].value);
  const [placeId, setPlaceId] = useState(null);
  const [sceneTitle, setSceneTitle] = useState('');
  const [storyId, setStoryId] = useState(null);
  const [episodeTitle, setEpisodeTitle] = useState(data.source?.channel || '');
  const [mapping, setMapping] = useState(() => initialMapping(data.speakers, characters, loadMemory(universe.id)));
  const [excluded, setExcluded] = useState(() => new Set());
  const [pending, setPending] = useState(false);

  const characterOptions = useMemo(
    () => [...characters].sort((a, b) => characterName(a).localeCompare(characterName(b), 'fr')).map((c) => ({ value: c.id, label: characterName(c) })),
    [characters],
  );
  const placeOptions = [...places].sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((p) => ({ value: p.id, label: p.name }));
  const storyOptions = [...stories].sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((s) => ({ value: s.id, label: s.name }));
  const charactersById = new Map(characters.map((c) => [c.id, c]));
  const speakersByKey = new Map(data.speakers.map((s) => [s.key, s]));
  const setSpeaker = (key, value) => setMapping((m) => ({ ...m, [key]: { ...m[key], ...value } }));

  // Message importé ? (intervenant non ignoré, message non décoché)
  const isKept = (m) => mapping[m.speaker]?.mode !== 'ignore' && !excluded.has(m.id);
  const kept = data.messages.filter(isKept);
  const unassigned = data.speakers.filter((s) => mapping[s.key]?.mode === 'character' && !mapping[s.key]?.characterId);
  const destinationOk = kind === 'roleplay' ? Boolean(placeId) : Boolean(storyId && episodeTitle.trim());
  const problem = !destinationOk
    ? kind === 'roleplay' ? 'Choisissez le lieu.' : 'Choisissez l’histoire et le titre de l’épisode.'
    : unassigned.length
      ? `Choisissez un personnage pour : ${unassigned.map((s) => s.name).join(', ')}.`
      : !kept.length ? 'Aucun message à importer.' : null;

  const submit = async () => {
    setPending(true);
    try {
      const messages = kept.map((m) => {
        const map = mapping[m.speaker];
        // Inconnu : id négatif (-1 pour « ??? », -2 pour « ??? 2 »…), comme /??? dans le roleplay
        const characterIds = map.mode === 'character' ? [map.characterId] : map.mode === 'unknown' ? [-(map.slot || 1)] : [];
        return { content: m.content, characterIds, createdAt: m.createdAt, attachments: m.attachments || [] };
      });
      const target = kind === 'roleplay' ? { type: 'place', placeId, sceneTitle: sceneTitle.trim() } : { type: 'episode', storyId, episodeTitle: episodeTitle.trim() };
      const result = await importsApi.discord({ universeId: universe.id, target, messages });
      saveMemory(universe.id, mapping);
      queryClient.invalidateQueries({ queryKey: ['roleplay'] });
      queryClient.invalidateQueries({ queryKey: ['entities'] });
      toast.success(`${plural(result.imported, 'message importé', 'messages importés')}.`);
      if (result.skippedAttachments) toast.error(`${plural(result.skippedAttachments, 'pièce jointe')} non récupérée(s) (lien expiré ou type non pris en charge).`);
      navigate(universePath(universe,
        result.episodeId ? `histoires/${result.storyId}/episodes/${result.episodeId}`
          : result.sceneId ? `roleplay/scenes/${result.sceneId}`
            : `roleplay/lieux/${result.placeId}`));
    } catch (error) {
      toast.error(error.message || 'L’import a échoué.');
      setPending(false);
    }
  };

  return (
    <div className={styles.form}>
      <section className={styles.section} aria-labelledby="import-destination">
        <h2 id="import-destination">Destination</h2>
        {kinds.length > 1 && <Segmented label="Importer dans" options={kinds} value={kind} onChange={setKind} />}
        {kind === 'roleplay' ? (
          <div className={styles.fields}>
            <Field label="Fil du lieu" required hint="Les messages prennent leur place dans le fil selon leur date Discord.">
              {(props) => <Combobox {...props} options={placeOptions} value={placeId} onChange={setPlaceId} placeholder="Choisir un lieu…" emptyText="Aucun lieu" {...createPlace} />}
            </Field>
            <Field label="Scène" hint="Facultatif : regroupe les messages importés dans une nouvelle scène.">
              {(props) => <Input {...props} value={sceneTitle} maxLength={255} onChange={(e) => setSceneTitle(e.target.value)} placeholder="Titre de la scène" />}
            </Field>
          </div>
        ) : (
          <div className={styles.fields}>
            <Field label="Histoire" required>
              {(props) => <Combobox {...props} options={storyOptions} value={storyId} onChange={setStoryId} placeholder="Choisir une histoire…" emptyText="Aucune histoire" {...createStory} />}
            </Field>
            <Field label="Titre du nouvel épisode" required hint="L’épisode est ajouté à la fin de l’histoire.">
              {(props) => <Input {...props} value={episodeTitle} maxLength={255} onChange={(e) => setEpisodeTitle(e.target.value)} />}
            </Field>
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="import-speakers">
        <h2 id="import-speakers">Intervenants</h2>
        <ul className={styles.speakers}>
          {data.speakers.map((s) => (
            <SpeakerRow
              key={s.key}
              universe={universe}
              speaker={s}
              value={mapping[s.key]}
              characterOptions={characterOptions}
              onChange={(value) => setSpeaker(s.key, value)}
            />
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="import-messages">
        <div className={styles.sectionHead}>
          <h2 id="import-messages">Messages</h2>
          <span className={styles.meta}>{plural(kept.length, 'message importé', 'messages importés')} sur {data.messages.length}</span>
        </div>
        <ol className={styles.messages}>
          {data.messages.map((m) => {
            const map = mapping[m.speaker];
            const ignored = map?.mode === 'ignore';
            const speaker = map?.mode === 'character' && map.characterId ? speakerOf(charactersById, map.characterId) : null;
            const who = map?.mode === 'character' ? (speaker ? characterName(speaker) : 'Personnage à choisir')
              : map?.mode === 'unknown' ? characterName(speakerOf(charactersById, -(map.slot || 1)))
                : map?.mode === 'narration' ? 'Narration' : 'Ignoré';
            return (
              <li key={m.id} className={cx(styles.message, !isKept(m) && styles.messageOff)}>
                <input
                  type="checkbox"
                  checked={isKept(m)}
                  disabled={ignored}
                  aria-label="Importer ce message"
                  onChange={(e) => setExcluded((set) => {
                    const next = new Set(set);
                    if (e.target.checked) next.delete(m.id);
                    else next.add(m.id);
                    return next;
                  })}
                />
                <div className={styles.messageBody}>
                  <div className={styles.messageHead}>
                    <strong>{who}</strong>
                    <span className={styles.meta}>{speakersByKey.get(m.speaker)?.name} · {formatRpDate(m.createdAt)}</span>
                    {m.attachments?.length > 0 && <span className={styles.meta}><ImageIcon aria-hidden /> {m.attachments.length}</span>}
                  </div>
                  {m.content && <p className={styles.messageText}>{m.content}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <footer className={styles.footer}>
        {problem && <p className={styles.meta}>{problem}</p>}
        <Button variant="primary" icon={Upload} loading={pending} disabled={Boolean(problem)} onClick={submit}>
          Importer {plural(kept.length, 'message')}
        </Button>
      </footer>
    </div>
  );
}

/** Un intervenant Discord : à quoi il correspond dans Codex. */
function SpeakerRow({ universe, speaker, value, characterOptions, onChange }) {
  const createCharacter = useQuickCreateProps('characters');
  const quickCreate = useQuickCreate('characters', universe.id);
  const [creating, setCreating] = useState(false);
  const exists = characterOptions.some((o) => normalizeText(o.label) === normalizeText(speaker.name));
  const createNamed = async () => {
    setCreating(true);
    const character = await quickCreate(speaker.name);
    setCreating(false);
    if (character) onChange({ characterId: character.id });
  };
  return (
    <li className={styles.speaker}>
      <img className={styles.avatar} src={speaker.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" />
      <div className={styles.speakerName}>
        <strong>{speaker.name}</strong>
        <span className={styles.meta}>
          {speaker.webhook ? 'Personnage (webhook)' : speaker.bot ? 'Bot' : 'Compte Discord'} · {plural(speaker.count, 'message')}
        </span>
      </div>
      <Select options={MODES} value={value?.mode} onChange={(mode) => onChange({ mode })} aria-label={`Correspondance de ${speaker.name}`} />
      {value?.mode === 'unknown' && (
        // Deux intervenants sur le même inconnu : un seul personnage inconnu ; « ??? 2 »… pour les distinguer
        <div className={styles.speakerCharacter}>
          <Select options={UNKNOWN_OPTIONS} value={value.slot || 1} onChange={(slot) => onChange({ slot: Number(slot) })} aria-label={`Inconnu de ${speaker.name}`} />
        </div>
      )}
      {value?.mode === 'character' && (
        <div className={styles.speakerCharacter}>
          <Combobox
            options={characterOptions}
            value={value.characterId}
            onChange={(characterId) => onChange({ characterId })}
            placeholder="Choisir un personnage…"
            emptyText="Aucun personnage"
            aria-label={`Personnage de ${speaker.name}`}
            {...createCharacter}
          />
          {!value.characterId && !exists && (
            <Button size="sm" icon={UserPlus} loading={creating} onClick={createNamed}>
              Créer « {speaker.name} »
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
