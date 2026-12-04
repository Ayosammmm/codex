import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ImagePlus, Music, Pencil, Trash2, X } from '@/components/ui/icons';
import { useToast } from '@/components/ui/Toast';
import { compressionNotice, isImageFile, prepareImage } from '@/components/ui/compressImage';
import { CharacterAvatar } from '@/components/characters/CharacterAvatar';
import { characterName } from '@/config/characters';
import { cx } from '@/components/ui/cx';
import { isHexColor } from '@/theme/color';
import { universePath } from '@/utils/universe';
import { BOLD_CLOSE, BOLD_OPEN, CODE_OPEN, CODE_CLOSE, formatRpDate, frenchSpacing, parseRp, shoutLevel, stripHeadingMarks } from './markup';
import { useAutoGrow } from './autoGrow';
import { messageSpeakers } from './unknownSpeakers';
import { MessageImage } from './MessageImage';
import { extractGifs } from './gifs';
import { MessageGif } from './MessageGif';
import { uploadUrl } from '@/api/client';
import { SoundPlayer } from '@/components/sound/SoundPlayer';
import { MAX_SOUND_SIZE, SOUND_ACCEPT, isSoundFile, soundName } from '@/components/sound/soundFiles';
import { ShoutBubble } from './ShoutBubble';
import { MessageRoll } from './MessageRoll';
import { MessageEffect } from './MessageEffect';
import styles from './Messages.module.scss';

const BOLD_SPLIT = new RegExp(`([${BOLD_OPEN}${BOLD_CLOSE}])`);
const CODE_SPLIT = new RegExp(`${CODE_OPEN}([^${CODE_CLOSE}]*)(?:${CODE_CLOSE}|$)`);

/**
 * Texte hors code : parties en gras et espace insécable devant ? et !
 * `state.bold` : gras en cours, gardé d'un morceau à l'autre (un gras peut entourer du code).
 */
function formatText(raw, key, state) {
  const text = frenchSpacing(stripHeadingMarks(raw)).replaceAll(CODE_CLOSE, '');
  if (!text.includes(BOLD_OPEN) && !text.includes(BOLD_CLOSE)) return state.bold ? <strong key={key}>{text}</strong> : <Fragment key={key}>{text}</Fragment>;
  return text.split(BOLD_SPLIT).map((part, i) => {
    if (part === BOLD_OPEN || part === BOLD_CLOSE) {
      state.bold = part === BOLD_OPEN;
      return null;
    }
    if (!part) return null;
    return state.bold ? <strong key={`${key}-${i}`}>{part}</strong> : <Fragment key={`${key}-${i}`}>{part}</Fragment>;
  });
}

/**
 * Texte d'un passage, avec ses parties en gras (**…**, marquées par parseRp), son code (```…```, tel quel :
 * en bloc s'il fait plusieurs lignes) et l'espace insécable devant ? et !
 */
export function MessageText({ text }) {
  const state = { bold: false };
  if (!text.includes(CODE_OPEN)) return formatText(text, 't', state);
  // split avec un groupe : [texte, code, texte, code, …, texte]
  return text.split(CODE_SPLIT).map((part, i) =>
    i % 2 ? (
      <code key={i} className={cx(styles.code, part.includes('\n') && styles.codeBlock)}>{part}</code>
    ) : (
      part && formatText(part, i, state)
    ),
  );
}

/**
 * Texte d'un message découpé selon les balises : chaque passage (narration, action, dialogue, pensée,
 * chuchotement, onomatopée, HRP) est sur sa propre ligne. `hideHrp` retire les passages HRP.
 * `plain` : type du texte sans balise ('dialogue' pour un personnage, 'narration' par défaut).
 * Une bulle avec des « ! » est hérissée de piques, plus ou moins selon leur nombre.
 * Les liens de GIF Tenor / Klipy sont affichés comme GIF sous le texte (voir gifs.js).
 * `tint` : couleur (#rrggbb) du personnage qui parle, qui teinte ses bulles (dialogue, pensée, chuchotement).
 */
export function MessageContent({ content, hideHrp = false, plain = 'narration', tint }) {
  // GIF Tenor / Klipy : liens retirés du texte, affichés à la fin
  const { text, gifs } = extractGifs(content);
  const segments = parseRp(text, { plain }).filter((s) => !(hideHrp && s.type === 'hrp'));
  return (
    <div className={cx(styles.content, tint && styles.tinted)} style={tint ? { '--bubble-tint': tint } : undefined}>
      {segments.map((s, i) => {
        const level = shoutLevel(s);
        // 2 « ! » et plus : bulle de cri (contour SVG à piques)
        if (level >= 2) {
          return (
            <ShoutBubble key={i} level={level} className={cx(styles[s.type], styles.shout, styles[`shout${level}`], s.heading && styles[`heading${s.heading}`])}>
              <MessageText text={s.text} />
            </ShoutBubble>
          );
        }
        return (
          <p key={i} className={cx(styles[s.type], level > 0 && styles.shout, level > 0 && styles[`shout${level}`], s.heading && styles[`heading${s.heading}`])}>
            {level === 1 && <span className={styles.burst} aria-hidden />}
            {s.type === 'hrp' && <span className={styles.hrpTag}>HRP</span>}
            <MessageText text={s.text} />
          </p>
        );
      })}
      {gifs.map((gif, i) => (
        <MessageGif key={`gif${i}`} gif={gif} />
      ))}
    </div>
  );
}

/** Couleur des bulles d'un message : couleur principale du premier personnage qui en a une (comme en visual novel). */
const speakerTint = (speakers) => speakers.find((c) => isHexColor(c.colors?.primary))?.colors.primary;

const shortTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

/**
 * Un message (système commun : fils et scènes du roleplay, récits d'épisodes). Trois présentations :
 * - au nom de personnages : avatars, noms, rédacteur et heure ;
 * - sans personnage : narration (titre « Narration », sans avatar), rédacteur et heure ;
 * - sans personnage et entièrement HRP : hors roleplay, au nom du joueur.
 * `continued` : suite d'un message du même rédacteur, avec les mêmes personnages (ou narration) : l'en-tête n'est pas répété
 * (heure au survol, dans la colonne des avatars).
 * `before` / `after` : contenu affiché juste avant / après le message (déplacements des personnages dans le roleplay…).
 * Un jet de hasard (/d20…) ou une mise en scène (/fond, /ambiance…) s'affiche sous le texte, qui en est le commentaire ;
 * l'image / le son d'une mise en scène ne sont pas affichés comme pièces jointes (ce sont le fond / l'ambiance).
 * - `canManage` : auteur ou admin (modifier / supprimer) ; `extraActions` : boutons ajoutés à côté, même sans `canManage`
 *   (ex. insérer avant / après : voir useMessageInsertion)
 * - `soundEnabled` : module « Son » actif (modification : un son peut être ajouté au message)
 * - `selectable` / `selected` / `onSelect(event)` : mode « scènes » (case à cocher ; un clic n'importe où sur
 *   le message la coche aussi, Maj+clic pour une plage)
 */
export function Message({ universe, message, charactersById, before, after, hideHrp, continued = false, canManage, extraActions, soundEnabled = false, onSave, onDelete, selectable, selected, onSelect, className }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  // Image en cours de modification : null (inchangée), { file, url } (nouvelle), 'removed' (retirée)
  const [imageEdit, setImageEdit] = useState(null);
  const toast = useToast();
  const imageInputRef = useRef(null);
  // Son en cours de modification : même principe
  const [soundEdit, setSoundEdit] = useState(null);
  const soundInputRef = useRef(null);
  // Aperçus locaux des nouveaux fichiers : URL libérées quand ils changent ou à la fermeture
  useEffect(() => () => imageEdit?.url && URL.revokeObjectURL(imageEdit.url), [imageEdit]);
  useEffect(() => () => soundEdit?.url && URL.revokeObjectURL(soundEdit.url), [soundEdit]);
  const startEditing = () => {
    setDraft(message.content);
    setImageEdit(null);
    setSoundEdit(null);
    setEditing(true);
  };
  const pickSound = (file) => {
    if (!file) return;
    if (!isSoundFile(file)) return toast.error('Le fichier doit être un son (mp3, ogg, wav…).');
    if (file.size > MAX_SOUND_SIZE) return toast.error('Son trop lourd (20 Mo maximum).');
    setSoundEdit({ file, url: URL.createObjectURL(file) });
  };
  const pickImage = async (file) => {
    if (!file) return;
    if (!isImageFile(file)) return toast.error('Seules les images peuvent être jointes.');
    try {
      // Au-delà de 5 Mo (limite du serveur) : compressée, avec notification
      const fitted = await prepareImage(file);
      if (fitted.compressed) toast.info(compressionNotice(fitted));
      setImageEdit({ file: fitted.file, url: URL.createObjectURL(fitted.file) });
    } catch (err) {
      toast.error(err.message);
    }
  };
  // Zone de modification : à la hauteur de son texte
  const editRef = useRef(null);
  useAutoGrow(() => (editRef.current ? [editRef.current] : []));
  const speakers = messageSpeakers(charactersById, message);
  const edited = new Date(message.updatedAt) - new Date(message.createdAt) > 2000;
  const authorName = message.author?.displayName || 'Compte supprimé';
  const narration = !speakers.length && !message.isHrp;
  const compact = continued; // pas d'en-tête

  if (hideHrp && message.isHrp) return null;

  // Image affichée pendant la modification : la nouvelle, sinon l'actuelle (sauf si retirée)
  const editedImageUrl = imageEdit === 'removed' ? null : imageEdit?.url || uploadUrl(message.imagePath);
  // Son affiché pendant la modification : { url, name } ou null
  const editedSound = soundEdit === 'removed' ? null : soundEdit ? { url: soundEdit.url, name: soundEdit.file.name } : message.soundPath && { url: uploadUrl(message.soundPath), name: soundName(message.soundPath) };
  const ambience = message.effect?.startsWith('ambience');
  const save = async () => {
    const text = draft.trim();
    // Texte vide accepté si le message garde une image, un son, un jet ou une mise en scène
    if (!text && !editedImageUrl && !editedSound && !message.roll && !message.effect) return toast.error('Le message est vide.');
    if (text === message.content && !imageEdit && !soundEdit) return setEditing(false);
    await onSave({
      content: text,
      ...(imageEdit?.file && { image: imageEdit.file }),
      ...(imageEdit === 'removed' && { removeImage: true }),
      ...(soundEdit?.file && { sound: soundEdit.file }),
      ...(soundEdit === 'removed' && { removeSound: true }),
    });
    setEditing(false);
  };

  const timeTitle = [`${formatRpDate(message.createdAt)} · par ${authorName}`, edited && `modifié le ${formatRpDate(message.updatedAt)}`].filter(Boolean).join(' · ');
  // `extraActions` (insérer avant / après…) : aussi sur les messages des autres ; modifier / supprimer : `canManage`
  const actions = (canManage || extraActions) && !editing && !selectable && (
    <span className={cx(styles.actions, compact && styles.floatingActions)}>
      {extraActions}
      {canManage && (
        <>
          <button type="button" onClick={startEditing} aria-label="Modifier le message" title="Modifier">
            <Pencil aria-hidden />
          </button>
          <button type="button" onClick={onDelete} aria-label="Supprimer le message" title="Supprimer">
            <Trash2 aria-hidden />
          </button>
        </>
      )}
    </span>
  );
  const label = narration ? `Narration de ${authorName}` : `Message de ${speakers.map(characterName).join(' & ') || authorName}`;

  return (
    <>
      {before}
      <article
        id={`rp-msg-${message.id}`}
        className={cx(
          styles.message,
          compact && styles.compact,
          message.isHrp && styles.messageHrp,
          selectable && styles.selectable,
          selected && styles.selected,
          className,
        )}
        onClick={selectable ? (e) => !e.target.closest('a, input') && onSelect(e) : undefined}
        aria-label={label}
      >
        {selectable && (
          // onClick plutôt que onChange : l'événement porte la touche Maj
          <input type="checkbox" className={styles.select} checked={selected} onChange={() => {}} onClick={onSelect} aria-label="Sélectionner ce message" />
        )}
        <div className={styles.avatars}>
          {compact ? (
            <time className={styles.sideTime} dateTime={message.createdAt} title={timeTitle}>
              {shortTime.format(new Date(message.createdAt))}
            </time>
          ) : speakers.length ? (
            speakers.slice(0, 3).map((c) => <CharacterAvatar key={c.id} character={c} round className={styles.avatar} />)
          ) : narration ? (
            <span className={styles.avatarSpacer} aria-hidden />
          ) : (
            <span className={cx(styles.avatar, styles.playerAvatar)} aria-hidden>{authorName.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <div className={styles.body}>
          {!compact && (
            <header className={styles.header}>
              {speakers.length ? (
                <span className={styles.names}>
                  {speakers.map((c, i) => (
                    <span key={c.id}>
                      {i > 0 && <span className={styles.amp}> & </span>}
                      {c.unknown ? (
                        <span className={styles.name}>{characterName(c)}</span>
                      ) : (
                        <Link to={universePath(universe, `personnages/${c.id}${c.formId ? `?forme=${c.formId}` : ''}`)} className={styles.name}>{characterName(c)}</Link>
                      )}
                      {/* Autre forme que la forme par défaut : son nom, entre parenthèses */}
                      {c.formId && <span className={styles.formName}> ({c.formName || 'Forme sans nom'})</span>}
                    </span>
                  ))}
                  <span className={styles.by}>par {authorName}</span>
                </span>
              ) : narration ? (
                <span className={styles.names}>
                  <span className={styles.narrationTitle}>Narration</span>
                  <span className={styles.by}>par {authorName}</span>
                </span>
              ) : (
                <span className={styles.names}>
                  <span className={styles.name}>{authorName}</span>
                  <span className={styles.playerTag}>HRP</span>
                </span>
              )}
              <time className={styles.time} dateTime={message.createdAt}>
                {formatRpDate(message.createdAt)}
              </time>
              {edited && (
                <time className={styles.time} dateTime={message.updatedAt}>
                  · modifié le {formatRpDate(message.updatedAt)}
                </time>
              )}
              {actions}
            </header>
          )}
          {compact && actions}
          {editing ? (
            <div className={styles.editBox}>
              <textarea
                value={draft}
                autoFocus
                rows={2}
                ref={editRef}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    save();
                  } else if (e.key === 'Escape') setEditing(false);
                }}
                onPaste={(e) => {
                  // Image collée : remplace celle du message
                  const file = [...(e.clipboardData?.files || [])].find(isImageFile);
                  if (file) {
                    e.preventDefault();
                    pickImage(file);
                  }
                }}
                aria-label="Modifier le message"
              />
              {/* Image du message : remplacée (bouton, collage) ou retirée */}
              <div className={styles.editImage}>
                {editedImageUrl && (
                  <span className={styles.attachment}>
                    <span>
                      <img src={editedImageUrl} alt={message.effect?.startsWith('background') ? 'Fond' : 'Image du message'} />
                      <button type="button" onClick={() => setImageEdit('removed')} aria-label="Retirer l’image" title="Retirer l’image">
                        <X aria-hidden />
                      </button>
                    </span>
                  </span>
                )}
                <button type="button" className={styles.editImageButton} onClick={() => imageInputRef.current?.click()}>
                  <ImagePlus aria-hidden /> {editedImageUrl ? 'Changer l’image' : 'Ajouter une image'}
                </button>
                {imageEdit && (
                  <button type="button" className={styles.editImageButton} onClick={() => setImageEdit(null)}>
                    Annuler le changement d’image
                  </button>
                )}
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    pickImage(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
              {/* Son du message (module « Son », ou son déjà joint) : remplacé ou retiré */}
              {(soundEnabled || message.soundPath) && (
                <div className={styles.editImage}>
                  {editedSound && (
                    <span className={styles.attachment}>
                      <span className={styles.soundAttachment}>
                        <SoundPlayer src={editedSound.url} label={editedSound.name} />
                        <button type="button" onClick={() => setSoundEdit('removed')} aria-label="Retirer le son" title="Retirer le son">
                          <X aria-hidden />
                        </button>
                      </span>
                    </span>
                  )}
                  <button type="button" className={styles.editImageButton} onClick={() => soundInputRef.current?.click()}>
                    <Music aria-hidden /> {editedSound ? (ambience ? 'Changer l’ambiance' : 'Changer le son') : ambience ? 'Ajouter une ambiance' : 'Ajouter un son'}
                  </button>
                  {soundEdit && (
                    <button type="button" className={styles.editImageButton} onClick={() => setSoundEdit(null)}>
                      Annuler le changement de son
                    </button>
                  )}
                  <input
                    ref={soundInputRef}
                    type="file"
                    accept={SOUND_ACCEPT}
                    hidden
                    onChange={(e) => {
                      pickSound(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              )}
              <p className={styles.editHint}>Entrée pour enregistrer · Échap pour annuler · une image collée remplace celle du message</p>
            </div>
          ) : (
            <>
              {message.content && (
                <MessageContent content={message.content} hideHrp={hideHrp} plain={speakers.length ? 'dialogue' : 'narration'} tint={speakerTint(speakers)} />
              )}
              {/* Suite d'un message (sans en-tête) : date de modification sous le texte */}
              {compact && edited && (
                <time className={styles.editedNote} dateTime={message.updatedAt}>
                  modifié le {formatRpDate(message.updatedAt)}
                </time>
              )}
              {message.roll && <MessageRoll roll={message.roll} />}
              {message.effect && <MessageEffect message={message} />}
              {message.imagePath && !message.effect && <MessageImage path={message.imagePath} />}
              {message.soundPath && !message.effect && <SoundPlayer src={uploadUrl(message.soundPath)} label={soundName(message.soundPath)} volume={0.5} className={styles.messageSound} />}
            </>
          )}
        </div>
      </article>
      {after}
    </>
  );
}
