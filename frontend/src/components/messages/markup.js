/**
 * Balises du roleplay écrit, découpées à l'affichage :
 *   ((texte))   hors roleplay (HRP)
 *   {texte}     onomatopée
 *   *texte*     action
 *   « texte »   citation (aussi "texte" et “texte”) : reste dans le passage qui l'entoure, guillemets compris
 *   [texte]     pensée
 *   ~texte~     chuchotement
 *   **texte**   gras, à l'intérieur de n'importe quel passage (ex. ***action en gras*** ou ***action** en partie*)
 *   # texte     titre, en début de ligne (# à ###, du plus grand au plus petit) : le passage de cette ligne
 *               s'affiche en grand (`heading` : 1, 2 ou 3), quel que soit son type (# *action*, ## [pensée]…)
 * Le reste (texte sans balise) est du dialogue dans un message de personnage, de la narration sinon
 * (voir `plain` de parseRp). Dans un dialogue, une pensée ou un chuchotement, les « ! » hérissent la bulle
 * de piques (3 niveaux : voir shoutLevel).
 * Les guillemets ne coupent jamais une bulle : un personnage peut citer quelque chose au milieu de sa réplique.
 * Un saut de ligne, lui, coupe toujours la bulle de dialogue (une bulle par ligne).
 * Les guillemets sont toujours affichés tels quels.
 * Narration (message sans personnage) : ni dialogue, ni onomatopée, ni exclamation : « … », "…" et {…} y restent
 * du texte de narration, et aucune bulle ne se hérisse. Les balises ne s'imbriquent pas ; à position égale, la première
 * de la liste l'emporte.
 * Les parenthèses simples (…) sont du texte ordinaire : seules les doubles ((…)) ont un sens (HRP).
 */
export const RP_MARKUP = [
  { type: 'narration', label: 'Narration', example: 'La pluie tombe sur le port.', hint: 'message sans personnage' },
  { type: 'dialogue', label: 'Dialogue', example: 'On lève l’ancre ce soir, comme dit le « vieux loup ».', hint: 'texte sans balise ; « … » et "…" citent sans couper la bulle' },
  { type: 'action', label: 'Action', example: '*Il pose sa chope.*', hint: '* … *' },
  { type: 'thought', label: 'Pensée', example: '[Pourvu qu’ils suivent…]', hint: '[ … ]' },
  { type: 'whisper', label: 'Chuchotement', example: '~Ils nous écoutent…~', hint: '~ … ~' },
  { type: 'shout', label: 'Exclamation', example: '« Non ! » « Non !! » « NON !!! »', hint: '! · !! · !!!' },
  { type: 'sound', label: 'Onomatopée', example: '{BAM}', hint: '{ … }' },
  { type: 'hrp', label: 'Hors roleplay', example: '((je reviens dans 5 min))', hint: '(( … ))' },
  { type: 'bold', label: 'Gras', example: '*Il frappe **fort** à la porte.*', hint: '** … **' },
  { type: 'heading', label: 'Titre', example: '# CHAPITRE I', hint: '# · ## · ### en début de ligne' },
];

/*
 * Gras : les **…** sont remplacés, avant le découpage, par deux caractères réservés (zone privée d'Unicode) qui
 * traversent les autres balises ; le texte des passages les contient, et MessageText (Message.jsx) les affiche en gras.
 * Le contenu du gras ne contient pas d'étoile : dans « ***texte*** », le gras est « **texte** » et l'action l'entoure.
 */
export const BOLD_OPEN = '\uE000';
export const BOLD_CLOSE = '\uE001';
const BOLD = /\*\*([^*\n]+?)\*\*/g;

/*
 * Titres : « # », « ## », « ### » en début de ligne deviennent, avant le découpage, un caractère réservé (un par niveau)
 * posé au début de la ligne ; le passage qui commence par lui (ou qui le suit sur la même ligne) prend `heading`.
 */
const HEADING_MARKS = ['\uE002', '\uE003', '\uE004'];
const HEADING = /^[ \t]*(#{1,3})[ \t]+(?=\S)/gm;
const HEADING_START = /^\s*([\uE002-\uE004])\s*/;
export const stripHeadingMarks = (text) => text.replace(/[\uE002-\uE004]/g, '');

/**
 * Typographie française : espace insécable devant « ? » et « ! » quand ils suivent un mot
 * (« Quoi?! » → « Quoi ?! », « Quoi ? » → espace rendue insécable). Les espaces déjà là sont remplacées ;
 * un « ? » seul, ou après un autre signe (« … ? »), reste tel quel. Les marques de gras (**…**) entre le mot
 * et le signe sont gardées à leur place.
 */
const NBSP_BEFORE_MARK = new RegExp(`([\\p{L}\\p{N}][${BOLD_OPEN}${BOLD_CLOSE}]*)[ \\u00A0\\u202F]*([${BOLD_OPEN}${BOLD_CLOSE}]*[?!])`, 'gu');
export const frenchSpacing = (text) => text.replace(NBSP_BEFORE_MARK, '$1\u00A0$2');


const PATTERN = /\(\(([\s\S]+?)\)\)|\{([^{}\n]+?)\}|\*([^*\n]+?)\*|«\s*([\s\S]+?)\s*»|“([\s\S]+?)”|"([^"]+?)"|\[([^[\]]+?)\]|~([^~\n]+?)~/g;
const GROUP_TYPES = [null, 'hrp', 'sound', 'action', 'dialogue', 'dialogue', 'dialogue', 'thought', 'whisper'];

// Bulles qui peuvent se hérisser de piques
const BUBBLES = new Set(['dialogue', 'thought', 'whisper']);

/** Intensité d'une bulle selon ses « ! » : 0 (aucun, ou passage d'une narration), 1, 2, ou 3 (trois et plus). */
export const shoutLevel = ({ type, text, calm }) => (BUBBLES.has(type) && !calm ? Math.min(3, (text.match(/!/g) || []).length) : 0);

// Balises sans effet dans une narration : laissées telles quelles dans le texte
const NOT_IN_NARRATION = new Set(['dialogue', 'sound']);

/**
 * Découpe un message : [{ type, text }], dans l'ordre. `plain` : type du texte sans balise
 * ('dialogue' pour un message de personnage, 'narration' sinon). Les passages vides sont omis.
 */
export function parseRp(content = '', { plain = 'narration' } = {}) {
  content = content.replace(BOLD, `${BOLD_OPEN}$1${BOLD_CLOSE}`).replace(HEADING, (_, h) => HEADING_MARKS[h.length - 1]);
  const narration = plain === 'narration';
  const segments = [];
  // Titre posé seul devant un passage balisé de la même ligne (# *action*) : appliqué à ce passage
  let pendingHeading = 0;
  const push = (segment) => {
    const mark = HEADING_START.exec(segment.text);
    const heading = mark ? HEADING_MARKS.indexOf(mark[1]) + 1 : pendingHeading;
    const text = stripHeadingMarks(segment.text).trim() ? (mark ? segment.text.slice(mark[0].length) : segment.text) : '';
    if (!text.trim()) {
      if (mark) pendingHeading = heading;
      return;
    }
    pendingHeading = 0;
    segments.push(heading ? { ...segment, text, heading } : { ...segment, text });
  };
  let buffer = ''; // texte sans balise en attente (en narration, « … » et {…} s'y ajoutent)
  const flush = () => {
    if (narration) {
      // Narration : un bloc, sauf les lignes de titre, détachées en passages à part
      let block = [];
      const pushBlock = () => {
        const text = block.join('\n').replace(/^\s*\n|\n\s*$/g, '');
        if (text.trim()) push({ type: plain, text });
        block = [];
      };
      for (const line of buffer.split('\n')) {
        if (HEADING_START.test(line)) {
          pushBlock();
          push({ type: plain, text: line.trim() });
        } else block.push(line);
      }
      pushBlock();
    } else {
      // Dialogue : une bulle par ligne (un saut de ligne coupe toujours la bulle)
      for (const line of buffer.split('\n')) if (line.trim()) push({ type: plain, text: line.trim() });
    }
    buffer = '';
  };
  let last = 0;
  for (const match of content.matchAll(PATTERN)) {
    buffer += content.slice(last, match.index);
    last = match.index + match[0].length;
    const group = match.findIndex((g, i) => i > 0 && g !== undefined);
    const type = GROUP_TYPES[group];
    // Guillemets : jamais une nouvelle bulle, la citation reste dans le texte qui l'entoure
    if (type === 'dialogue' || (narration && NOT_IN_NARRATION.has(type))) {
      buffer += match[0];
      continue;
    }
    flush();
    push({ type, text: match[group].trim(), ...(narration && { calm: true }) });
  }
  buffer += content.slice(last);
  flush();
  return segments;
}

/*
 * Passages trop longs pour une boîte de visual novel : au-delà de LONG_TEXT caractères, le texte est coupé en
 * round(longueur / LONG_TEXT) morceaux (2 au moins) de tailles proches, chaque coupure en fin de phrase
 * (la plus proche de la taille visée). Sans fin de phrase, le passage reste entier.
 */
export const LONG_TEXT = 500;
// Fin de phrase : . ! ? … (répétés), suivis éventuellement de guillemets, parenthèse, crochet, étoile ou fin de gras, puis d'un blanc
const SENTENCE_END = new RegExp(`[.!?…]+[»"”)\\]*${BOLD_CLOSE}]*(?=\\s)`, 'g');

export function splitLongText(text, limit = LONG_TEXT) {
  if (text.length <= limit) return [text];
  const ends = [...text.matchAll(SENTENCE_END)].map((m) => m.index + m[0].length);
  const parts = Math.max(2, Math.round(text.length / limit));
  const cuts = [];
  for (let k = 1; k < parts; k += 1) {
    const target = (k * text.length) / parts;
    const after = ends.filter((e) => e > (cuts.at(-1) ?? 0) && e < text.length);
    if (!after.length) break;
    const best = after.reduce((a, e) => (Math.abs(e - target) < Math.abs(a - target) ? e : a));
    cuts.push(best);
  }
  const bounds = [0, ...cuts, text.length];
  return bounds.slice(1).map((end, i) => text.slice(bounds[i], end).trim()).filter(Boolean);
}

const timeFormat = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
/** Date d'un message ou d'une scène : 15/11/26 22:30. */
export const formatRpDate = (date) => (date ? timeFormat.format(new Date(date)) : '');

const GROUP_WINDOW = 30 * 60 * 1000; // au-delà, l'en-tête est répété

/**
 * Le message `m` suit-il `prev` sans répéter l'en-tête ? Même rédacteur, mêmes personnages (ou narration
 * des deux côtés), même nature (RP / HRP), même scène, et moins de 30 minutes d'écart.
 */
export const continuesMessage = (prev, m) =>
  Boolean(prev) &&
  prev.author?.id === m.author?.id &&
  prev.characterIds.join() === m.characterIds.join() &&
  // Changement de forme d'un personnage : nouvel en-tête (nouvel avatar)
  JSON.stringify(prev.characterForms || {}) === JSON.stringify(m.characterForms || {}) &&
  prev.isHrp === m.isHrp &&
  prev.sceneId === m.sceneId &&
  new Date(m.createdAt) - new Date(prev.createdAt) < GROUP_WINDOW;
