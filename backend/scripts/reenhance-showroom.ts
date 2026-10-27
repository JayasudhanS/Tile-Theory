import { listRooms, reenhanceRoom } from '../src/showroom/studioRooms.js'

/*
  npm run showroom:reenhance [roomId …]

  Runs every finished TT Virtual Showroom 360° (or just the rooms named)
  through Real-ESRGAN again — for rooms made while the upscaler was missing.
  Local work only: no AI request, nothing to pay. Each room keeps its old
  picture unless the upscaler really ran.
*/
const only = process.argv.slice(2)
const rooms = (await listRooms()).filter((r) => r.status === 'ready' && r.panoKey && (only.length === 0 || only.includes(r.id)))
console.log(`Re-enhancing ${rooms.length} room${rooms.length === 1 ? '' : 's'}…`)
for (const r of rooms) {
  const t = Date.now()
  const res = await reenhanceRoom(r.id)
  console.log(`  ${res.ok ? 'done   ' : 'skipped'} ${r.name} (${r.id}) — ${res.note} — ${Math.round((Date.now() - t) / 1000)}s`)
}
process.exit(0)
