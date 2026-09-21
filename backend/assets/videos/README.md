# Video assets

Drop real catalogue videos here. Filenames must match the `fileKey` recorded for
each video in the database (see `backend/src/data/catalogue.js` for the seeded
names: `terra.mp4`, `lumen.mp4`, `basalt.mp4`, `mica.mp4`).

Until a file exists, `/api/videos/:id/file` returns 404 and the in-app player
shows a clearly-marked "asset pending" state rather than a broken control
(spec §29). That is intentional — do not add placeholder files, because a
placeholder plays as a corrupt video and looks worse than an honest empty state.

Encode as H.264 MP4 (or WebM). Serve pre-encoded; there is no transcoding step.
