/**
 * Balises du roleplay écrit, découpées à l'affichage :
 *   ((texte))   hors roleplay (HRP)
 *   {texte}     onomatopée
 *   *texte*     action
 *   « texte »   citation (aussi "texte" et “texte”) : reste dans le passage qui l'entoure, guillemets compris
 *   [texte]     pensée
 *   ~~texte~~   chuchotement (un ~ seul reste du texte : « ~10 km », « ~ »)
 *   **texte**   gras, à l'intérieur de n'importe quel passage (ex. ***action en gras*** ou ***action** en partie*)
 *   # texte     titre, en début de ligne (# à ###, du plus grand au plus petit) : le passage de cette ligne
 *               s'affiche en grand (`heading` : 1, 2 ou 3), quel que soit son type (# *action*, ## [pensée]…)
 *   ```texte``` code, tel quel (aucune balise n'y est lue), sur une ou plusieurs lignes ; un mot seul sur la
 *               première ligne (```js) est le langage, non affiché
 * Le reste (texte sans balise) est du dialogue dans un message de personnage, de la narration sinon
 * (voir `plain` de parseRp). Dans un dialogue, une pensée ou un chuchotement, les « ! » collés (!, !!, !!!) hérissent
 * la bulle de piques (3 niveaux : voir shoutLevel).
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
  { type: 'whisper', label: 'Chuchotement', example: '~~Ils nous écoutent…~~', hint: '~~ … ~~' },
  { type: 'shout', label: 'Exclamation', example: '« Non ! » « Non !! » « NON !!! »', hint: '! · !! · !!!' },
  { type: 'sound', label: 'Onomatopée', example: '{BAM}', hint: '{ … }' },
  { type: 'hrp', label: 'Hors roleplay', example: '((je reviens dans 5 min))', hint: '(( … ))' },
  { type: 'bold', label: 'Gras', example: '*Il frappe **fort** à la porte.*', hint: '** … **' },
  { type: 'heading', label: 'Titre', example: '# CHAPITRE I', hint: '# · ## · ### en début de ligne' },
  { type: 'code', label: 'Code', example: 'Il tape ```ouvrir --porte *nord*``` sur le terminal.', hint: '``` … ```' },
];

/*
 * Code : chaque ```…``` est mis de côté avant le découpage (ses balises ne sont pas lues), remplacé par un repère
 * (CODE_OPEN, un caractère pour son numéro, CODE_CLOSE) qui traverse les autres balises sans couper la ligne ;
 * le passage qui le contient reçoit ensuite son texte entre CODE_OPEN et CODE_CLOSE, que MessageText affiche en code.
 */
export const CODE_OPEN = '';
export const CODE_CLOSE = '';
const CODE = /```(?:([A-Za-z0-9_+-]+)[ \t]*\n)?([\s\S]+?)```/g;
const CODE_REF = new RegExp(`${CODE_OPEN}([\\s\\S])${CODE_CLOSE}`, 'g');
const CODE_INDEX_BASE = 0xf000; // numéro du bloc : caractère de la zone privée d'Unicode

/** Texte → { text (blocs de code remplacés par leur repère), restore(texte) (repères → code marqué) }. */
function setCodeAside(content) {
  const blocks = [];
  const text = content.replace(CODE, (whole, _lang, code) => {
    // Sans contenu (```` ``` ```` vide…) : laissé tel quel
    const clean = code.replace(/^\n+|\s+$/g, '');
    if (!clean) return whole;
    blocks.push(clean);
    return `${CODE_OPEN}${String.fromCharCode(CODE_INDEX_BASE + blocks.length - 1)}${CODE_CLOSE}`;
  });
  return {
    text,
    restore: (s) => (blocks.length ? s.replace(CODE_REF, (_, i) => `${CODE_OPEN}${blocks[i.charCodeAt(0) - CODE_INDEX_BASE]}${CODE_CLOSE}`) : s),
  };
}

/**
 * Morceau de passage → même morceau avec son code refermé à la fin et rouvert au début s'il coupe un bloc de code
 * (passage long lu en plusieurs fois, lettres en train d'apparaître). `open` : le morceau commence dans un bloc.
 */
export function balanceCode(text, open = false) {
  let inside = open;
  for (const ch of text) {
    if (ch === CODE_OPEN) inside = true;
    else if (ch === CODE_CLOSE) inside = false;
  }
  return { text: `${open ? CODE_OPEN : ''}${text}${inside ? CODE_CLOSE : ''}`, open: inside };
}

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


const PATTERN = /\(\(([\s\S]+?)\)\)|\{([^{}\n]+?)\}|\*([^*\n]+?)\*|«\s*([\s\S]+?)\s*»|“([\s\S]+?)”|"([^"]+?)"|\[([^[\]]+?)\]|~~((?:(?!~~)[^\n])+?)~~/g;
const GROUP_TYPES = [null, 'hrp', 'sound', 'action', 'dialogue', 'dialogue', 'dialogue', 'thought', 'whisper'];

// Bulles qui peuvent se hérisser de piques
const BUBBLES = new Set(['dialogue', 'thought', 'whisper']);

/**
 * Intensité d'une bulle selon ses « ! » collés : 0 (aucun, ou passage d'une narration), 1 (« ! »), 2 (« !! »),
 * ou 3 (« !!! » et plus). Seule la plus longue suite compte : « Non ! Va-t'en ! » reste au niveau 1.
 * Les marques de gras entre deux « ! » ne coupent pas la suite.
 */
const EXCLAMATION_RUNS = new RegExp(`!(?:[${BOLD_OPEN}${BOLD_CLOSE}]*!)*`, 'g');
export const shoutLevel = ({ type, text, calm }) => {
  if (!BUBBLES.has(type) || calm) return 0;
  const longest = Math.max(0, ...(text.match(EXCLAMATION_RUNS) || []).map((run) => run.replace(/[^!]/g, '').length));
  return Math.min(3, longest);
};

// Balises sans effet dans une narration : laissées telles quelles dans le texte
const NOT_IN_NARRATION = new Set(['dialogue', 'sound']);

/**
 * Découpe un message : [{ type, text }], dans l'ordre. `plain` : type du texte sans balise
 * ('dialogue' pour un message de personnage, 'narration' sinon). Les passages vides sont omis.
 */
export function parseRp(content = '', { plain = 'narration' } = {}) {
  // Code mis de côté d'abord : ni gras, ni titre, ni balise à l'intérieur
  const code = setCodeAside(content);
  content = code.text.replace(BOLD, `${BOLD_OPEN}$1${BOLD_CLOSE}`).replace(HEADING, (_, h) => HEADING_MARKS[h.length - 1]);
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
    const restored = code.restore(text);
    segments.push(heading ? { ...segment, text: restored, heading } : { ...segment, text: restored });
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
  // Coupure au milieu d'un bloc de code : chaque morceau garde son code marqué
  let open = false;
  return bounds
    .slice(1)
    .map((end, i) => text.slice(bounds[i], end).trim())
    .filter(Boolean)
    .map((part) => {
      const balanced = balanceCode(part, open);
      open = balanced.open;
      return balanced.text;
    });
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
