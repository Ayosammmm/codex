import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpDown, ImageIcon, Upload } from '@/components/ui/icons';
import { useUniverses } from '@/api/queries';
import { devtoolsApi } from '@/api/devtools';
import { AppHeader } from '@/components/layout/AppHeader';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { formatRpDate } from '@/components/messages/markup';
import { plural, universePath } from '@/utils/universe';
import { TITLE_LEVEL, usePageTitle } from '@/utils/usePageTitle';
import page from '../Page.module.scss';
import styles from './DevtoolsPage.module.scss';

/*
 * Outils de test (/devtools) : page cachée, liée nulle part, réservée aux super admins (vérifié aussi par le serveur).
 * Outils par univers : import Discord, replacement des messages mal placés par d'anciens imports, optimisation des images.
 */

const formatSize = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} Mo` : `${Math.round(bytes / 1024)} Ko`);

export default function DevtoolsPage() {
  usePageTitle('Outils de test', TITLE_LEVEL.page);
  const { data: universes = [] } = useUniverses();
  const [universeId, setUniverseId] = useState('');
  const universe = universes.find((u) => u.id === Number(universeId));

  return (
    <>
      <AppHeader />
      <main className={`${page.main} ${page.mainSpaced}`}>
        <h1 className={page.title}>Outils de test</h1>
        <p className={page.lead}>Page cachée, réservée aux super admins. Les outils s’appliquent à l’univers choisi.</p>

        <Field label="Univers">
          {(props) => (
            <Select
              {...props}
              options={universes.map((u) => ({ value: u.id, label: u.name }))}
              value={universeId}
              onChange={setUniverseId}
              placeholder="Choisir un univers…"
            />
          )}
        </Field>

        {universe && (
          // Nouvel univers : outils remis à zéro
          <div key={universe.id} className={styles.tools}>
            <section className={styles.tool}>
              <h2>Importer depuis Discord</h2>
              <p className={styles.meta}>
                Fichier JSON du bot Discord (<code>/codex-roleplay</code>, <code>/codex-story</code>) : vers le fil d’un lieu ou un nouvel épisode.
              </p>
              <div>
                <Button as={Link} to={universePath(universe, 'import-discord')} icon={Upload}>
                  Ouvrir l’import
                </Button>
              </div>
            </section>
            <ReorderTool universeId={universe.id} />
            <OptimizeTool universeId={universe.id} />
          </div>
        )}
      </main>
    </>
  );
}

/** Replacement par date des messages des fils mal placés par d'anciens imports (aperçu, puis application). */
function ReorderTool({ universeId }) {
  const toast = useToast();
  const [report, setReport] = useState(null);
  const [pending, setPending] = useState(false);
  const run = async (apply) => {
    setPending(true);
    try {
      const result = await devtoolsApi.reorderThreads(universeId, apply);
      setReport(result);
      if (apply) toast.success(`${plural(result.moved, 'message replacé', 'messages replacés')}.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPending(false);
    }
  };
  return (
    <section className={styles.tool}>
      <h2>Replacer les messages par date</h2>
      <p className={styles.meta}>
        Messages des fils importés avant que l’import ne respecte les dates : replacés selon leur date d’envoi. Les messages insérés à la main ne bougent
        pas. (Aussi en ligne de commande : <code>node scripts/reorderThreadsByDate.js &lt;id&gt;</code>.)
      </p>
      <div className={styles.actions}>
        <Button icon={ArrowUpDown} loading={pending && !report} onClick={() => run(false)}>Analyser</Button>
        {report && !report.applied && report.moved > 0 && (
          <Button variant="primary" loading={pending} onClick={() => run(true)}>
            Replacer {plural(report.moved, 'message')}
          </Button>
        )}
      </div>
      {report && (
        <div className={styles.report}>
          <p>
            {report.total} messages dans les fils · {report.applied ? `${plural(report.moved, 'message replacé', 'messages replacés')}` : report.moved ? `${plural(report.moved, 'message')} à replacer` : 'rien à replacer'}
          </p>
          {!report.applied && report.places.map((p) => (
            <div key={p.placeId}>
              <strong>Lieu {p.placeId}</strong> : {plural(p.count, 'message')}, du {formatRpDate(p.from)} au {formatRpDate(p.to)}
              <ul>
                {p.samples.map((s) => (
                  <li key={s.id}>#{s.id} · {formatRpDate(s.createdAt)} · « {s.content} »</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Optimisation des images et GIF de l'univers (tâche de fond, suivie toutes les secondes). */
function OptimizeTool({ universeId }) {
  const toast = useToast();
  const [jobId, setJobId] = useState(null);
  const [job, setJob] = useState(null);
  const running = Boolean(jobId) && job?.status !== 'done' && job?.status !== 'error';

  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      devtoolsApi.job(jobId).then(setJob, (err) => {
        toast.error(err.message);
        setJob({ status: 'error', error: err.message });
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [running, jobId, toast]);

  const start = async () => {
    if (!window.confirm('Réencoder toutes les images de cet univers ? Les fichiers sont remplacés sur le serveur (seulement si la nouvelle version est plus légère).')) return;
    try {
      setJob(null);
      setJobId((await devtoolsApi.optimizeImages(universeId)).jobId);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <section className={styles.tool}>
      <h2>Optimiser les images</h2>
      <p className={styles.meta}>
        Toutes les images et GIF de l’univers (fiches, albums, messages…) sont réencodés dans leur format, mêmes noms : JPEG qualité 82, PNG sans perte,
        WebP qualité 82, GIF optimisés ; réduits à 2560 px au plus. Un fichier n’est remplacé que s’il gagne au moins 5 %.
      </p>
      <div className={styles.actions}>
        <Button variant="primary" icon={ImageIcon} loading={running} onClick={start}>Optimiser</Button>
      </div>
      {job && (
        <div className={styles.report}>
          {job.status === 'error' && !job.total ? (
            <p>Erreur : {job.error}</p>
          ) : (
            <>
              <progress max={job.total || 1} value={job.processed || 0} />
              <p>
                {job.processed} / {job.total} images traitées · {plural(job.optimized, 'optimisée')}
                {job.optimized > 0 && ` · ${formatSize(job.before)} → ${formatSize(job.after)} (−${formatSize(job.before - job.after)})`}
                {job.status === 'done' && ' · terminé'}
              </p>
              {job.errors?.length > 0 && (
                <ul>
                  {job.errors.slice(0, 10).map((e) => (
                    <li key={e.file}>{e.file} : {e.error}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
