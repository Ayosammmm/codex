/**
 * GIF Tenor et Klipy collés dans un message : leurs liens sont retirés du texte et affichés sous lui, dans l'ordre.
 * - fichier direct (media.tenor.com/…/x.gif, static.klipy.com/…/x.webp, lien court tenor.com/abc.gif…) : image,
 *   ou vidéo muette en boucle pour un .mp4 / .webm ;
 * - page Tenor (tenor.com/view/…-gif-123, aussi avec une langue : tenor.com/fr/view/…) : lecteur officiel de Tenor
 *   (tenor.com/embed/123).
 * Les pages Klipy (klipy.com/gifs/…) ne donnent pas le fichier sans passer par l'API de Klipy (clé requise) :
 * elles restent du texte.
 */

const URL_IN_TEXT = /https?:\/\/[^\s<>"«»]+/g;
const MEDIA_HOSTS = /(^|\.)(tenor\.com|klipy\.com)$/i;
const MEDIA_EXT = /\.(gif|webp|mp4|webm)$/i;
const TENOR_PAGE = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?view\/[^/]*?(\d+)\/?$/i;

/** { kind: 'image' | 'video' | 'tenor', src } pour un lien de GIF reconnu, sinon null. */
export function gifFromUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!MEDIA_HOSTS.test(url.hostname)) return null;
  const ext = MEDIA_EXT.exec(url.pathname)?.[1]?.toLowerCase();
  if (ext) return { kind: ext === 'mp4' || ext === 'webm' ? 'video' : 'image', src: url.href };
  const tenor = /^(www\.)?tenor\.com$/i.test(url.hostname) && TENOR_PAGE.exec(url.pathname);
  if (tenor) return { kind: 'tenor', src: `https://tenor.com/embed/${tenor[1]}` };
  return null;
}

/**
 * Sépare les GIF du texte : { text, gifs }. Les lignes vidées par le retrait d'un lien disparaissent ;
 * un lien qui n'est pas un GIF reste dans le texte.
 */
export function extractGifs(content = '') {
  const gifs = [];
  const text = content.replace(URL_IN_TEXT, (match) => {
    // Ponctuation collée au lien (« regarde https://…gif. ») : laissée dans le texte
    const [, link, tail] = /^(.*?)([.,;:!?)\]]*)$/.exec(match);
    const gif = gifFromUrl(link);
    if (!gif) return match;
    gifs.push(gif);
    return tail;
  });
  if (!gifs.length) return { text: content, gifs };
  return { text: text.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim(), gifs };
}
