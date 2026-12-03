import styles from './Messages.module.scss';

/** GIF Tenor / Klipy d'un message (voir gifs.js) : image, vidéo en boucle, ou lecteur Tenor. */
export function MessageGif({ gif }) {
  if (gif.kind === 'video') return <video src={gif.src} className={styles.gif} autoPlay loop muted playsInline aria-label="GIF" />;
  if (gif.kind === 'tenor') return <iframe src={gif.src} title="GIF Tenor" className={styles.gifEmbed} loading="lazy" allowFullScreen />;
  return <img src={gif.src} alt="GIF" loading="lazy" decoding="async" className={styles.gif} referrerPolicy="no-referrer" />;
}
