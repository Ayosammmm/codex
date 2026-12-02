const sequelize = require('../config/database');
const { misplacedThreadMessages, applyThreadOrder } = require('../services/chronology');

/*
 * Replace selon leur date les messages des fils mal placés par d'anciens imports Discord (voir
 * services/chronology.js, misplacedThreadMessages). Aussi disponible dans la page /devtools.
 *
 * Usage (depuis backend/) :
 *   node scripts/reorderThreadsByDate.js <universeId>          → aperçu, ne modifie rien
 *   node scripts/reorderThreadsByDate.js <universeId> --apply  → applique
 */

async function main() {
  const universeId = Number(process.argv[2]);
  const apply = process.argv.includes('--apply');
  if (!Number.isInteger(universeId) || universeId <= 0) {
    console.error('Usage : node scripts/reorderThreadsByDate.js <universeId> [--apply]');
    process.exit(1);
  }
  sequelize.options.logging = false;

  const { total, changes } = await misplacedThreadMessages(universeId);
  console.log(`${total} messages dans les fils de l'univers ${universeId}, ${changes.length} à replacer selon leur date.`);
  const byPlace = new Map();
  for (const c of changes) byPlace.set(c.placeId, [...(byPlace.get(c.placeId) || []), c]);
  for (const [placeId, list] of byPlace) {
    console.log(`  lieu ${placeId} : ${list.length} message(s), du ${list[0].createdAt.toISOString()} au ${list.at(-1).createdAt.toISOString()}`);
    for (const c of list.slice(0, 3)) console.log(`    #${c.id} ${c.createdAt.toISOString()} « ${c.content.slice(0, 50).replace(/\n/g, ' ')} »`);
  }

  if (!changes.length) return;
  if (!apply) {
    console.log('\nAperçu seulement. Relancez avec --apply pour appliquer.');
    return;
  }
  await applyThreadOrder(changes);
  console.log('✓ Messages replacés.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
