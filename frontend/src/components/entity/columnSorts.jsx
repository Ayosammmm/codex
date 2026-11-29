import { dash } from './EntityTable';

/**
 * Tri, filtre et regroupement par colonne des tableaux d'entités (voir withColumnFeatures).
 *
 * Une colonne est triable si elle a un `sortKey` (tri de la liste, ex. SORTS de config/groups.js) ou une fonction
 * `sortValue(item)` → nombre, texte, ou null / '' (valeur absente, toujours en dernier). withColumnSorts crée alors
 * le tri correspondant (clé « col_<clé de la colonne> »), à passer à useListState avec ceux de la liste.
 */

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
export const isEmptyValue = (v) => v == null || v === '' || (typeof v === 'number' && Number.isNaN(v));

/** Compare deux valeurs de tri : nombres, sinon texte (ordre français, nombres dans le texte compris). */
export function compareValues(a, b) {
  if (isEmptyValue(a) || isEmptyValue(b)) return isEmptyValue(a) - isEmptyValue(b);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/** Texte d'une liste d'éléments nommés (« Arcadia, Valdor »), pour trier une colonne de liens. */
export const namesOf = (items, name = (i) => i?.name) => (items || []).map(name).filter(Boolean).join(', ');

/**
 * Tris de la liste complétés par ceux des colonnes (`sortValue`) ; colonnes avec leur `sortKey`.
 * Renvoie { sorts, columns }.
 */
export function withColumnSorts(sorts, columns) {
  const known = new Set(sorts.map((s) => s.key));
  const extra = [];
  const withKeys = columns.map((c) => {
    if (c.sortKey && known.has(c.sortKey)) return c;
    if (!c.sortValue) return c;
    const key = `col_${c.key}`;
    extra.push({ key, label: c.label, value: c.sortValue, compare: (a, b) => compareValues(c.sortValue(a), c.sortValue(b)) });
    return { ...c, sortKey: key };
  });
  return { sorts: [...sorts, ...extra], columns: withKeys };
}

// --- Filtres et regroupements par colonne -----------------------------------------

/**
 * Valeurs de filtre / regroupement d'une fiche pour une colonne : [{ value, label, color?, order? }].
 * - `groupValues(item)` de la colonne s'il existe (ex. un groupe par élément d'une liste) ;
 * - sinon la valeur de tri (`sortValue`) : une valeur, libellé identique.
 */
const entriesOf = (column, item) => {
  if (column.groupValues) {
    return column.groupValues(item).filter((e) => e != null && !isEmptyValue(e.value ?? e)).map((e) => (typeof e === 'object' ? e : { value: e, label: String(e) }));
  }
  const v = column.sortValue(item);
  return isEmptyValue(v) ? [] : [{ value: v, label: String(v), order: v }];
};

/**
 * Critères de filtre et de regroupement (voir useListState) complétés par ceux des colonnes : chaque colonne
 * triable ou avec `groupValues` en devient un, avec pour options les valeurs présentes dans `items`.
 * Une colonne déjà couverte par un critère de la liste (`criterion`, `edit.criterion` ou même clé) le réutilise.
 * Pas de critère pour la colonne du nom (une valeur par fiche : la recherche suffit) ni pour `groupable: false`.
 */
export function withColumnCriteria(criteria, columns, items) {
  const known = new Set(criteria.map((c) => c.key));
  const extra = [];
  for (const c of columns) {
    if (c.required || c.groupable === false || (!c.groupValues && !c.sortValue)) continue;
    if ([c.criterion, c.edit?.criterion, c.key].some((k) => k && known.has(k))) continue;
    const options = new Map();
    for (const item of items) for (const e of entriesOf(c, item)) if (!options.has(String(e.value))) options.set(String(e.value), e);
    if (!options.size) continue;
    extra.push({
      key: `col_${c.key}`,
      label: c.label,
      noneLabel: `${c.label} : non renseigné`,
      values: (item) => entriesOf(c, item).map((e) => String(e.value)),
      options: [...options.values()]
        .sort((a, b) => compareValues(a.order ?? a.label, b.order ?? b.label))
        .map(({ value, label, color }) => ({ value: String(value), label, color })),
    });
  }
  return [...criteria, ...extra];
}

/**
 * Tout ce qu'il faut à un tableau d'entités : tris et critères de la liste complétés par ses colonnes
 * (voir withColumnSorts, withColumnCriteria). Renvoie { sorts, criteria, columns }.
 */
export function withColumnFeatures({ sorts, criteria, columns, items }) {
  const sorted = withColumnSorts(sorts, columns);
  return { sorts: sorted.sorts, columns: sorted.columns, criteria: withColumnCriteria(criteria, columns, items) };
}

// --- Dates de création et de modification ---------------------------------------

const DATE = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
const timeOf = (value) => {
  const t = value ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? null : t;
};

const dateColumn = (key, label, defaultHidden) => ({
  key,
  label,
  defaultHidden,
  sortValue: (item) => timeOf(item[key]),
  // Regroupement / filtre par mois (« novembre 2026 »), du plus ancien au plus récent
  groupValues: (item) => {
    const t = timeOf(item[key]);
    if (t == null) return [];
    const d = new Date(t);
    return [{ value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: MONTH.format(t), order: d.getFullYear() * 12 + d.getMonth() }];
  },
  render: (item) => {
    const t = timeOf(item[key]);
    // Date courte ; date et heure au survol
    return t == null ? dash : <time dateTime={new Date(t).toISOString()} title={DATE_TIME.format(t)}>{DATE.format(t)}</time>;
  },
});

/** Colonnes « Créé le » (masquée par défaut) et « Modifié le » (affichée), triables. */
export const timestampColumns = () => [dateColumn('createdAt', 'Créé le', true), dateColumn('updatedAt', 'Modifié le', false)];
