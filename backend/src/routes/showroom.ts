import { Router, type Request } from 'express'
import { route, param, notFound, ApiError, parseBody } from '../http.js'
import { requireAuth } from '../auth/middleware.js'
import { record, requireReason } from '../activity.js'
import { z } from 'zod'
import * as rooms from '../showroom/studioRooms.js'
import * as runs from '../showroom/panoramaRuns.js'

/*
  TT VIRTUAL SHOWROOM — the rooms made in the studio.

    GET    /api/showroom/rooms             every room, newest first, with its state
    POST   /api/showroom/rooms/:id/retry   make the 360° again (failed, or remade)
    DELETE /api/showroom/rooms/:id         take a room out of the showroom
    GET    /api/showroom/rooms/:id/runs    every 360° attempt for it (Admin)
    POST   /api/showroom/rooms/:id/rating  good or bad, and what was wrong

  Rooms are ADDED from the approve step of a mockup (routes/renders.ts), where
  the person who made it says yes and picks the category. Retrying or removing
  one is for that person or an Admin. requireAuth per route — see the note in
  routes/studio.ts.
*/

export const showroomRouter = Router()

const mayChange = (req: Request, row: rooms.ShowroomRoomRow) =>
  req.user?.role === 'admin' || row.createdBy === req.user?.id

showroomRouter.get('/showroom/rooms', requireAuth, route(async (_req, res) => {
  res.json(await rooms.listRooms())
}))

showroomRouter.post('/showroom/rooms/:id/retry', requireAuth, route(async (req, res) => {
  const row = await rooms.getRoom(param(req, 'id'))
  if (!row) throw notFound('That room is no longer in the showroom.')
  if (!mayChange(req, row)) throw new ApiError(403, 'Only the person who added this room, or an Admin, can try it again.')
  if (row.status === 'generating') throw new ApiError(409, 'Its 360° view is already being made.')
  /* A failed room is tried again; a ready one is REMADE — the new 360°
     replaces the old one only once it has been made. */
  await rooms.retryPanorama(row.id)
  res.json({ queued: true })
}))

showroomRouter.delete('/showroom/rooms/:id', requireAuth, route(async (req, res) => {
  const row = await rooms.getRoom(param(req, 'id'))
  if (!row) throw notFound('That room is no longer in the showroom.')
  if (!mayChange(req, row)) throw new ApiError(403, 'Only the person who added this room, or an Admin, can remove it.')
  const reason = requireReason(req, 'removing this room from the showroom')
  await rooms.deleteRoom(row.id)
  await record(req, {
    action: 'deleted', entityType: 'showroom', entityId: row.id,
    entityName: `${row.name} · ${row.category}`, reason,
  })
  res.json({ deleted: true })
}))

/*
  THE 360° RUN HISTORY — prompts, timings, cost and validation scores. For
  Admins: it is how the pipeline is judged, not something a client sees.
*/
showroomRouter.get('/showroom/rooms/:id/runs', requireAuth, route(async (req, res) => {
  if (req.user?.role !== 'admin') throw new ApiError(403, 'Only an Admin can see how a 360° was made.')
  res.json(await runs.runsFor(param(req, 'id')))
}))

/*
  A PERSON'S VERDICT on a room's 360° — kept with the run that made it, so
  the pipeline can be improved from real judgements. Anyone signed in may
  rate; the last rating stands.
*/
const ratingSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1)]),
  feedback: z.string().trim().max(1000).default(''),
})

showroomRouter.post('/showroom/rooms/:id/rating', requireAuth, route(async (req, res) => {
  const row = await rooms.getRoom(param(req, 'id'))
  if (!row) throw notFound('That room is no longer in the showroom.')
  const input = parseBody(ratingSchema, req.body)
  const rated = await runs.rateLatest(row.id, input.rating, input.feedback, req.user!.id)
  if (!rated) throw new ApiError(409, 'This room has no finished 360° to rate yet.')
  res.json({ rated: true })
}))
