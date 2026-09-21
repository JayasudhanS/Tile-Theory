THE PREVIOUS LIGHT PALETTE — replaced on 20 September 2026 (§103)

The light theme was rebuilt around the owner's showroom design sheets: a
sunlit plaster wall, warm cream panels and walnut-amber buttons. The palette
it replaced is kept here in full, because this project has no version
control and a palette is the kind of thing an owner sometimes wants back.

It lived in frontend/src/styles/tokens.css, in the :root[data-theme="light"]
block, and was described as:

    Pure Alabaster  #F9F8F6  the canvas
    Studio White    #FFFFFF  cards, filters, sidebars
    Terracotta Clay #D97452  the accent
    Sage Leaf       #7A8F75  positive states
    Soft Charcoal   #2B2D2F  text and borders
    Linen Gray      #8C8E90  muted meta

old-light-tokens.css holds the block exactly as it was. To go back, paste it
over the current :root[data-theme="light"] block, and either delete
frontend/src/styles/scenes.css (and its import in main.tsx) or leave it — the
photographs would then sit behind the old cream panels.
