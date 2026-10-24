import { Router, type Request } from 'express'
import { route, param, notFound, ApiError } from '../http.js'
import { requireAuth } from '../auth/middleware.js'
import { record, requireReason } from '../activity.js'
import * as rooms from '../showroom/studioRooms.js'

/*
  TT VIRTUAL SHOWROOM — the rooms made in the studio.

    GET    /api/showroom/rooms             every room, newest first, with its state
    POST   /api/showroom/rooms/:id/retry   make the 360° again (failed, or remade)
    DELETE /api/showroom/rooms/:id         take a room out of the showroom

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
