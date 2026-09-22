import type { Product, Collection } from '../data/types'
import { tileFaceUri } from './TileImage'
import { SceneArt } from './SceneArt'
import './CatalogueBoard.css'

/*
  A SAMPLE BOARD, as the reference app's iPanel actually draws one.

  My first attempt at this got the rail right and the board wrong. I built a
  dark card with one large tile face and a brass plate — because the frame I
  worked from was blurred. A sharper frame (video 0:21) shows something quite
  different, and much better:

    · a WHITE sheet, portrait, roughly 3:4
    · the brand wordmark centred at the very top, with a tagline under it
    · a room photograph spanning the width
    · below that, a two-column grid of COLOURWAY RUNS — each one a heading, a
      few rows of tile laid in running bond, and its specification in small type
    · bolts at all four corners, fixing it to a rail top and bottom

  So a board is not a product. It is a PAGE of a printed sample book, showing
  one family of materials in a room and then laid out the way they would
  actually be installed. That is why the reference can put a whole range on a
  wall and let someone walk along it — the unit of browsing is the family, not
  the tile.

  Filters still decide what appears: a board only draws the products that
  survived them, and a family with nothing left does not get a board at all.
*/

export function CatalogueBoard({ collection, products, index, onOpen }: {
  collection: Collection | undefined
  products: Product[]
  index: number
  onOpen: (productId: string) => void
}) {
  /* Six runs is what fits two columns on a 3:4 sheet without crushing the type.
     The rest of the family is still reachable — it is one tap into iCollection
     — and a page that tries to hold forty is a page nobody reads. */
  const runs = products.slice(0, 6)
  const overflow = products.length - runs.length

  return (
    <article
      className="cboard"
      style={{ animationDelay: `${Math.min(index, 10) * 55}ms` }}
    >
      {/* Four fixings, as on the real thing: the board is bolted to a rail top
          and bottom, not hung from a hook. */}
      <span className="cboard__bolt cboard__bolt--tl" aria-hidden />
      <span className="cboard__bolt cboard__bolt--tr" aria-hidden />
      <span className="cboard__bolt cboard__bolt--bl" aria-hidden />
      <span className="cboard__bolt cboard__bolt--br" aria-hidden />

      <div className="cboard__sheet">
        <header className="cboard__brand">
          <strong>Tile Theory</strong>
          <em>Tile &amp; Surfaces</em>
        </header>

        {/* The hero: this family, in a room. */}
        <div className="cboard__scene">
          <SceneArt kind="interior" products={products.slice(0, 3)} seed={index * 13 + 5} className="cboard__sceneart" />
        </div>

        <h3 className="cboard__family">{collection?.name ?? 'Range'}</h3>

        <div className="cboard__runs">
          {runs.map((p) => (
            <button key={p.id} className="cboard__run" onClick={() => onOpen(p.id)}>
              <span className="cboard__runname">{p.name}</span>
              <RunningBond product={p} />
              <span className="cboard__runspec">
                {p.size.replace('x', '×')}<br />
                {p.finish}<br />
                {p.code}
              </span>
            </button>
          ))}
        </div>

        {overflow > 0 && (
          <p className="cboard__more">+{overflow} more in this collection</p>
        )}
      </div>
    </article>
  )
}

/*
  A short run of tile laid in RUNNING BOND — staggered courses, the way a wall
  is actually tiled. Three courses is enough to show the stagger; a straight
  grid would show the material but not the layout, and the layout is half of
  what a client is deciding.

  The face is a background image rather than an <img> per brick so a run of
  fourteen bricks is one decoded bitmap, not fourteen.
*/
function RunningBond({ product }: { product: Product }) {
  const face = tileFaceUri(product)

  /* Offsets per course, as a fraction of a brick. The first and last bricks of
     an offset course are cut, which is exactly what happens on a real wall. */
  const courses = [0, 0.5, 0.25]

  return (
    <span className="rbond" aria-hidden>
      {courses.map((offset, c) => (
        <span key={c} className="rbond__course" style={{ marginLeft: `${offset * -26}%` }}>
          {[0, 1, 2, 3, 4].map((b) => (
            <span
              key={b}
              className="rbond__brick"
              /* QUOTED. tileFaceUri returns a data: URI built with
                 encodeURIComponent, which leaves parentheses alone — so the
                 SVG's own rgba(...) closes the CSS url() early and the whole
                 declaration is dropped. The bricks were in the DOM and painting
                 nothing. Double quotes are safe: encodeURIComponent DOES escape
                 them. */
              style={{ backgroundImage: `url("${face}")` }}
            />
          ))}
        </span>
      ))}
    </span>
  )
}
