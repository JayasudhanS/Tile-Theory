import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getFullCatalogue } from '../src/repo/catalogue.js'

/*
  Writes the offline snapshot the frontend boots from.

  This is what keeps "one catalogue" true across the frontend/backend split: the
  catalogue is authored once — now in the DATABASE — and the frontend's copy is a
  GENERATED artifact, never hand-edited. The app still refreshes from the API when
  the backend is reachable; the snapshot exists so it opens instantly and survives
  weak showroom Wi-Fi (spec §16 stage 5).

  Run after any catalogue change:  npm run sync:catalogue
*/

const here = dirname(fileURLToPath(import.meta.url))
const OUT = join(here, '../../frontend/src/data/catalogue.snapshot.json')

const catalogue = await getFullCatalogue()

/*
  Only boards that ship with Tile Theory belong in the snapshot. Owner boards are made
  in a showroom, may carry a client's project, and would otherwise be baked into
  the frontend bundle and shipped to every other device. The app still receives
  them live from the API.
*/
const snapshot = {
  ...catalogue,
  moodboards: catalogue.moodboards.filter((b) => b.origin === 'seed'),
}
const ownerBoardsExcluded = catalogue.moodboards.length - snapshot.moodboards.length

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  ...snapshot,
}))

console.log(`snapshot → ${OUT}`)
console.log(
  `  ${catalogue.products.length} products · ${catalogue.collections.length} collections · ` +
  `${catalogue.catalogues.length} catalogues · ${catalogue.videos.length} videos · ` +
  `${catalogue.rooms.length} rooms · ` +
  `${snapshot.moodboards.length} seed boards`,
)
if (ownerBoardsExcluded > 0) {
  console.log(`  (${ownerBoardsExcluded} owner-created board(s) excluded — they stay server-side)`)
}
process.exit(0)
