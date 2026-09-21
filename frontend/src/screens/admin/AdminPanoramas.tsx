import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../data/apiClient'
import { assetUrl } from '../../components/TileImage'
import { AssetRow } from './AssetRow'
import { AdminHead } from './AdminPage'
import './AdminScreens.css'

/*
  360° PANORAMAS — an optional extra, on a page of its own.

  They used to share each room's card with its flat photograph. A card
  offering two pictures, one of them "optional" and 2:1, made the main upload
  the confusing one — and that slot was in fact uploading through the panorama
  kind, so a normal photo was refused outright.

  A panorama hangs on a TTMockup mockup and adds a 360° switch to it there. A
  showroom that never shoots 360° can ignore this page and nothing anywhere is
  incomplete; the overview's readiness figure does not count it either.
*/

type PanoRoom = { id: string; name: string; category: string; panoKey: string | null }

export function AdminPanoramas() {
  const navigate = useNavigate()
  const [rooms, setRooms] = useState<PanoRoom[] | null>(null)

  const load = useCallback(async () => {
    const res = await api<{ rooms: PanoRoom[] }>('/api/assets/targets')
    setRooms(res.ok ? res.data.rooms : [])
  }, [])

  useEffect(() => { void load() }, [load])

  const all = rooms ?? []
  const withPano = all.filter((r) => r.panoKey).length

  return (
    <div className="ascr">
      <AdminHead
        kicker="Optional extra"
        title="360° panoramas"
        lede={<>
          A 360° panorama lets someone <strong>look all the way round</strong> a
          mockup — TTMockup offers a 360° switch on any mockup that has one. A mockup
          without one is not missing anything; skip this page if you do not shoot 360°.
        </>}
        feeds={{
          label: '360° viewer',
          to: '/panorama',
          says: 'the optional look-around walk',
        }}
        tally={[{ label: 'In the 360° viewer', value: withPano, of: all.length }]}
      />

      <div className="optnote">
        <span className="optnote__tag">Optional</span>
        <span className="optnote__text">
          Looking for the mockup pictures themselves? They are added, with their
          name, category and description, under TTMockup.
        </span>
        <button onClick={() => navigate('/admin/mockups')}>TTMockup →</button>
      </div>

      <div className="ascr__briefwrap">
        <details className="ascr__brief">
          <summary>How to shoot a 360° panorama</summary>
          <ol>
            <li>
              <b>Equirectangular, exactly 2:1.</b> 4096×2048 minimum. A normal wide
              photo is refused here — it would wrap round the viewer and bend the room.
            </li>
            <li>
              <b>Full sphere, 360°×180°.</b> Ceiling and floor included, or a client
              looking up finds grey.
            </li>
            <li>
              <b>Camera at eye height, tripod level.</b> A tilted horizon makes the
              floor slide as you turn and cannot be fixed afterwards.
            </li>
          </ol>
          <p>
            A 360 camera (Insta360, Ricoh Theta) gives you this straight out of its
            app; a phone works too, via Google Street View → Photo Sphere. No masks
            are needed — the viewer shows the room as shot.
          </p>
        </details>
      </div>

      {rooms === null ? (
        <div className="ascr__skeleton">{[0, 1, 2].map((i) => <span key={i} />)}</div>
      ) : all.length === 0 ? (
        <p className="ascr__empty">No mockups yet. Add one under TTMockup, then give it a 360° view here.</p>
      ) : (
        <div className="pnr__list">
          {all.map((r) => (
            <AssetRow
              key={r.id}
              title={r.name}
              sub={r.category}
              attached={r.panoKey}
              preview={r.panoKey ? assetUrl(r.panoKey, 'preview') : null}
              accept="image/jpeg,image/png,image/webp,image/tiff"
              hint="Equirectangular 2:1 · 4096×2048+"
              uploadTo="/api/assets/pano"
              attachTo={`/api/assets/attach/rooms/${r.id}/pano`}
              emptyNote="Not in the 360° viewer"
              onChanged={load}
            />
          ))}
        </div>
      )}
    </div>
  )
}
