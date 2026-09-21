import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { repository } from '../data/repository'
import { useUiStore } from '../store/useUiStore'
import { useDesignStore, productIdsOf } from '../store/useDesignStore'
import { ModuleHeader } from '../components/ModuleHeader'
import { DesignCanvas } from '../components/DesignCanvas'
import { SceneArt } from '../components/SceneArt'
import { PanelSection, ChevronRight } from '../components/ui'
import './DecoCover.css'

/*
  DECODE CORNER (spec §14, diagram §10) — the module where designs are made.

  Renamed from "Deco Cover" to match the reference app, whose plinth reads
  "Decode Corner — Trade Non-Tile Moodboard" (REFERENCE.md §8). It is the
  largest single section of the recording, nearly half of it, and it has its own
  identity: a warm wooden wall with finished boards hanging on it in frames,
  each with an engraved plaque beneath.

  Two working areas over one shared Material Library, plus IVA. The split is
  deliberate and the spec is explicit about it: a Moodboard answers "what does
  this look like together?", Free Style answers "what does this look like laid
  out?". Different conversations, so different rooms.

  This hub is the way in and the shelf of everything already made.
*/

export function DecoCover() {
  const navigate = useNavigate()
  const presentMode = useUiStore((s) => s.presentMode)
  const startNew = useDesignStore((s) => s.startNew)
  const saved = useDesignStore((s) => s.saved)

  /* The reference splits the two kinds of work into tabs rather than stacking
     them, so the owner sees a full row of one kind at a glance. */
  const [tab, setTab] = useState<'moodboards' | 'freestyle'>('moodboards')
  const seeded = repository.seededMoodboards()
  const boards = [...saved.filter((d) => d.kind === 'moodboard'), ...seeded]
  const designs = saved.filter((d) => d.kind === 'freestyle')

  return (
    <div className="deco">
      <ModuleHeader
        title="Decode Corner"
        kicker="Trade Non-Tile Moodboard"
        count={
          <span className="deco__count">
            <strong>{boards.length + designs.length}</strong> saved works
          </span>
        }
      />

      <div className="deco__body">
        {!presentMode && (
          <aside className="deco__rail">
            <span className="deco__railhead">Create</span>
            <button className="deco__navitem is-on" onClick={() => navigate('/deco/moodboard')}>
              <span className="deco__navicon"><BoardIcon /></span>
              <span className="deco__navtext"><strong>Moodboard</strong><em>Curate a palette</em></span>
            </button>
            <button className="deco__navitem" onClick={() => { startNew('freestyle'); navigate('/deco/freestyle') }}>
              <span className="deco__navicon"><FreeIcon /></span>
              <span className="deco__navtext"><strong>Free Style</strong><em>Build a layout</em></span>
            </button>
            <button className="deco__navitem" onClick={() => navigate('/deco/iva')}>
              <span className="deco__navicon"><IvaIcon /></span>
              <span className="deco__navtext"><strong>IVA</strong><em>Visual assistant</em></span>
            </button>

            <span className="deco__railhead deco__railhead--sp">Library</span>
            <button className="deco__navitem deco__navitem--slim" onClick={() => navigate('/favourites')}>
              <span className="deco__navicon"><StarIcon /></span>
              <span className="deco__navtext"><strong>Favourites</strong></span>
            </button>
            {/* Was pointing at /panel — iPanel is the TILE studio, and Decode
                Corner is explicitly the non-tile one. Its own library now. */}
            <button className="deco__navitem deco__navitem--slim" onClick={() => navigate('/deco/materials')}>
              <span className="deco__navicon"><GridIcon /></span>
              <span className="deco__navtext"><strong>Materials</strong></span>
            </button>
          </aside>
        )}

        <main className="deco__main scroll">
          <div className="deco__welcome">
            <h2>Design something for this client.</h2>
            <p>Boards curate a palette; Free Style lays out a real arrangement. Both end in a QR the client can scan.</p>
          </div>

          <div className="deco__tabs">
            <button
              className={`deco__tab ${tab === 'moodboards' ? 'is-on' : ''}`}
              onClick={() => setTab('moodboards')}
            >MOODBOARDS</button>
            <button
              className={`deco__tab ${tab === 'freestyle' ? 'is-on' : ''}`}
              onClick={() => setTab('freestyle')}
            >FREE STYLE</button>
          </div>
          {tab === 'moodboards' && (
          <section className="deco__sec">
            <div className="deco__sechead">
              <h3>Moodboards</h3>
              <button className="deco__seclink" onClick={() => navigate('/deco/moodboard')}>
                View all <ChevronRight />
              </button>
            </div>
            {/*
              Finished boards hang on the wall in frames, each with an engraved
              plaque beneath it — the reference's own gallery (REFERENCE.md §8).
              A moodboard is a finished piece of work being shown to a client,
              not a row of thumbnails, and framing it says so.
            */}
            <div className="deco__gallery">
              {boards.slice(0, 4).map((b, i) => (
                <button key={b.id} className="hboard" style={{ animationDelay: `${i * 55}ms` }}
                  onClick={() => navigate('/deco/moodboard')}>
                  <span className="hboard__wire" aria-hidden />
                  <span className="hboard__frame">
                    <span className="hboard__mount">
                      <DesignCanvas items={b.items} editable={false} />
                    </span>
                  </span>
                  <span className="hboard__plaque">
                    <strong>{b.name}</strong>
                    <em>{productIdsOf(b.items).length} products{b.seeded ? '' : ' · on this iPad'}</em>
                  </span>
                </button>
              ))}
              <button className="hboard hboard--new"
                onClick={() => { startNew('moodboard'); navigate('/deco/moodboard?edit=1') }}>
                <span className="hboard__wire" aria-hidden />
                <span className="hboard__frame hboard__frame--empty">
                  <span className="hboard__plus">+</span>
                </span>
                <span className="hboard__plaque"><strong>New board</strong><em>Start from nothing</em></span>
              </button>
            </div>
          </section>
          )}

          {tab === 'freestyle' && (
          <section className="deco__sec">
            <div className="deco__sechead">
              <h3>Free Style designs</h3>
              <button className="deco__seclink" onClick={() => { startNew('freestyle'); navigate('/deco/freestyle') }}>
                New design <ChevronRight />
              </button>
            </div>
            {designs.length > 0 ? (
              <div className="deco__row">
                {designs.slice(0, 4).map((d, i) => (
                  <button key={d.id} className="wcard" style={{ animationDelay: `${i * 45}ms` }}
                    onClick={() => { useDesignStore.getState().load(d); navigate('/deco/freestyle') }}>
                    <span className="wcard__art"><DesignCanvas items={d.items} editable={false} /></span>
                    <span className="wcard__meta">
                      <strong>{d.name}</strong>
                      <em>{productIdsOf(d.items).length} products</em>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="deco__empty">
                <p>No designs yet. Open Free Style and pull materials onto the canvas.</p>
                <button className="deco__emptybtn" onClick={() => { startNew('freestyle'); navigate('/deco/freestyle') }}>
                  Start a design
                </button>
              </div>
            )}
          </section>
          )}
        </main>

        {!presentMode && (
          <aside className="deco__side">
            <div className="deco__iva">
              <SceneArt kind="interior" products={repository.allProducts().slice(40, 42)} seed={31} className="deco__ivaart" />
              <div className="deco__ivaveil" />
              <div className="deco__ivatext">
                <span className="deco__ivakicker">Visual Assistant</span>
                <strong>Describe a room and see the tile in it.</strong>
                <p>For spaces that are not in TTMockup — a client's own kitchen, a particular lobby.</p>
                <button className="deco__ivabtn" onClick={() => navigate('/deco/iva')}>Start with IVA</button>
              </div>
            </div>

            <PanelSection title="Quick actions">
              <div className="deco__quick">
                <button onClick={() => navigate('/deco/materials')}><GridIcon /> Browse materials</button>
                <button onClick={() => navigate('/mockup')}><RoomIcon /> Room mockups</button>
                <button onClick={() => navigate('/favourites')}><StarIcon /> This visit's favourites</button>
              </div>
            </PanelSection>

            <PanelSection title="How this ends">
              <p className="deco__note">
                Save keeps a design on this iPad. <strong>Submit</strong> freezes it, puts a QR on
                the cast screen and produces the PDF the client downloads.
              </p>
            </PanelSection>
          </aside>
        )}
      </div>
    </div>
  )
}

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
function BoardIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="8.5" height="8.5" rx="1.5" /><rect x="14" y="3" width="7" height="5.5" rx="1.5" /><circle cx="7.2" cy="17.8" r="3.6" /><rect x="13.5" y="12" width="7.5" height="9" rx="1.5" /></svg> }
function FreeIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="4" width="8" height="8" rx="1.4" /><rect x="13" y="4" width="8" height="8" rx="1.4" /><rect x="3" y="14" width="8" height="7" rx="1.4" /><rect x="13" y="14" width="8" height="7" rx="1.4" /></svg> }
function IvaIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="2.5" y="5" width="19" height="14" rx="2" /><path d="M2.5 16l5-4.5 3.5 3 4.5-5 6 6.5" /><circle cx="8" cy="9.5" r="1.5" /></svg> }
function StarIcon() { return <svg viewBox="0 0 24 24" {...S}><path d="M12 3.5l2.6 5.6 6 .8-4.4 4.2 1.1 6L12 17.3 6.7 20.1l1.1-6L3.4 9.9l6-.8z" /></svg> }
function GridIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></svg> }
function RoomIcon() { return <svg viewBox="0 0 24 24" {...S}><rect x="2.5" y="4" width="19" height="13" rx="1.5" /><path d="M2.5 17l4-4 3 2.5 4-4.5 8 6" /></svg> }
