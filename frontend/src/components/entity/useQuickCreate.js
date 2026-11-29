import { useCallback } from 'react';
import { useOutletContext } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { RESOURCES } from '@/api/resources';
import { entityKeys, universeKeys } from '@/api/queries';
import { useToast } from '@/components/ui/Toast';
import { characterName } from '@/config/characters';

// Message de confirmation : « Lieu « Arcadia » créé. »
const NOUNS = {
  characters: ['Personnage', 'créé'],
  places: ['Lieu', 'créé'],
  groups: ['Groupe', 'créé'],
  species: ['Espèce', 'créée'],
  creatures: ['Créature', 'créée'],
  stories: ['Histoire', 'créée'],
  events: ['Événement', 'créé'],
  customEntities: ['Fiche', 'créée'],
};

/** Données de création à partir du nom saisi. Personnage : premier mot = prénom, la suite = nom. */
const payloadOf = (resource, name) => {
  if (resource !== 'characters') return { name };
  const [firstname, ...rest] = name.trim().split(/\s+/);
  return { firstname, name: rest.join(' ') || null };
};
const labelOf = (resource, entity) => (resource === 'characters' ? characterName(entity) : entity.name);

/**
 * Création express d'une entité à partir de son seul nom (personnage, lieu, groupe, espèce, événement, fiche de mod…),
 * depuis un champ de choix (Combobox `onCreate`). `extra` : autres données de création (ex. { modId, typeKey } d'un mod). L'entité est enregistrée tout de suite et ajoutée
 * à la liste en cache, pour être aussitôt proposée et choisie dans le formulaire.
 * Renvoie `async (nom) => entité | null` (null en cas d'erreur, signalée par une notification).
 */
export function useQuickCreate(resource, universeId, extra = null) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const extraKey = extra ? JSON.stringify(extra) : '';

  return useCallback(
    async (name) => {
      try {
        const entity = await RESOURCES[resource].create({ ...payloadOf(resource, name), ...extra, universe_id: universeId });
        queryClient.setQueryData(entityKeys.list(resource, universeId), (list) => (list ? [...list, entity] : [entity]));
        queryClient.setQueryData(entityKeys.detail(resource, entity.id), entity);
        queryClient.invalidateQueries({ queryKey: universeKeys.list() }); // compteurs
        queryClient.invalidateQueries({ queryKey: ['auth'] }); // une entité créée par un éditeur lui est liée
        const [noun, created] = NOUNS[resource] || ['Fiche', 'créée'];
        toast.success(`${noun} « ${labelOf(resource, entity)} » ${created}.`);
        return entity;
      } catch (error) {
        toast.error(error.message || 'La création a échoué.');
        return null;
      }
    },
    // `extra` : objet recréé à chaque rendu chez l'appelant, comparé par son contenu (`extraKey`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resource, universeId, queryClient, toast, extraKey],
  );
}

/** Variante pour un Combobox : `onCreate` qui renvoie l'id de l'entité créée. */
export function useQuickCreateId(resource, universeId, extra = null) {
  const create = useQuickCreate(resource, universeId, extra);
  return useCallback(async (name) => (await create(name))?.id ?? null, [create]);
}

// Libellé de la proposition de création dans la liste : « Créer le lieu « Arcadia » »
const CREATE_LABELS = {
  characters: (name) => `Créer le personnage « ${name} »`,
  places: (name) => `Créer le lieu « ${name} »`,
  groups: (name) => `Créer le groupe « ${name} »`,
  species: (name) => `Créer l’espèce « ${name} »`,
  creatures: (name) => `Créer la créature « ${name} »`,
  stories: (name) => `Créer l’histoire « ${name} »`,
  events: (name) => `Créer l’événement « ${name} »`,
  customEntities: (name) => `Créer la fiche « ${name} »`,
};

/**
 * Props d'un Combobox pour créer l'entité cherchée si elle n'existe pas : `{ onCreate, createLabel }`.
 * Univers de la page (useOutletContext) ; `extra` : voir useQuickCreate.
 *   <Combobox options={…} value={…} onChange={…} {...useQuickCreateProps('places')} />
 */
export function useQuickCreateProps(resource, extra = null) {
  const { universe } = useOutletContext();
  const onCreate = useQuickCreateId(resource, universe.id, extra);
  return { onCreate, createLabel: CREATE_LABELS[resource] || ((name) => `Créer « ${name} »`) };
}

/** Valeur d'un champ parent pour un Combobox : le formulaire garde l'id en texte ('' = aucun), les options en nombre. */
export const parentValue = (id) => (id === '' || id == null ? null : Number(id));
