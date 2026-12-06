import { describe, it, expect, afterEach } from 'vitest'
import { buildPrompt, cleanSize, placementsFor } from '../src/ai/mockups.js'
import { generateImage, imageAiStatus, ImageAiError } from '../src/ai/imageGen.js'
import type { ApiProduct } from '../src/repo/catalogue.js'

/*
  WHAT THE IMAGE MODEL IS ACTUALLY ASKED FOR.

  A mockup costs money and takes most of a minute, so the things that decide
  whether it comes back right — which tile goes where, at what real size, and
  the fidelity settings on the request — are checked here rather than found
  out in front of a client.

  The OpenAI call runs against a stubbed fetch: no key, no spend, and the
  assertion is on the request that WOULD have been sent.
*/

const tile = (over: Partial<ApiProduct>): ApiProduct => ({
  id: 'p', name: 'Tile', code: 'C', collectionId: 'c', brand: 'Varmora', category: '', pattern: '',
  type: 'Stone', finish: 'Matt', colour: 'Beige', size: '600x600', thickness: '9mm', description: '',
  sizes: [], finishes: [], images: [], status: 'published', availability: '', availabilityNote: '',
  ...over,
})

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const ref = (label: string) => ({ data: png, mime: 'image/png' as const, label })

describe('the brief sent to the image model', () => {
  it('names each tile, its surface and its real-world scale', () => {
    const prompt = buildPrompt({
      description: 'A bright kitchen',
      hasRoom: false,
      placed: [
        { surface: 'Floor', product: tile({ id: 'a', name: 'Salina White', size: '800x2400' }) },
        { surface: 'Walls', product: tile({ id: 'b', name: 'Bruma Beige', size: '600x1200' }) },
      ],
    })
    expect(prompt).toContain('A bright kitchen')
    expect(prompt).toContain('"Salina White" — reference image 1')
    expect(prompt).toContain('"Bruma Beige" — reference image 2')
    expect(prompt).toContain('the floor, across the whole visible floor area')
    /* The scale line is what stops eight courses appearing where two belong:
       counts to check the picture against, not an adjective. An 800 mm tile
       goes 4.4 times across a 3.5 m wall and 1.1 times up a 2.7 m one. */
    expect(prompt).toContain('about 4.4 fit across and about 1.1 from floor')
    expect(prompt).toContain('about 5.8 fit across and about 2.3 from floor')
    expect(prompt).toContain('Each tile is 800×2400 mm between joints')
    expect(prompt).toContain('Never substitute, recolour, restyle')
  })

  it('numbers the tiles from image 2 when the room photo is image 1', () => {
    const prompt = buildPrompt({
      description: '',
      hasRoom: true,
      placed: [{ surface: 'Floor', product: tile({ name: 'Micare Metal' }) }],
    })
    expect(prompt).toContain('REFERENCE IMAGE 1 IS THE CLIENT')
    expect(prompt).toContain('"Micare Metal" — reference image 2')
    /* The room's own geometry is the thing that must not move. */
    expect(prompt).toContain('camera position')
    expect(prompt).not.toContain('Create a new photorealistic interior')
  })

  it('states the scale as counts that can be checked', () => {
    const prompt = buildPrompt({
      description: '',
      hasRoom: false,
      placed: [
        { surface: 'Floor', product: tile({ id: 'a', name: 'Square', size: '800x800' }) },
        { surface: 'Walls', product: tile({ id: 'b', name: 'Mini', size: '75x300' }) },
      ],
    })
    expect(prompt).toContain('about 4.4 fit across and about 3.4 from floor')
    /* A mosaic-scale tile is dozens across — the model has to be told. */
    expect(prompt).toContain('about 47 fit across')
  })

  it('draws the size chosen for this room, not the catalogue size', () => {
    const prompt = buildPrompt({
      description: '',
      hasRoom: false,
      placed: [{ surface: 'Floor', product: tile({ id: 'a', name: 'Plank', size: '1200x600' }), size: '300x600' }],
    })
    expect(prompt).toContain('300 × 600 mm')
    expect(prompt).not.toContain('1200 × 600 mm')
    expect(prompt).toContain('Each tile is 300×600 mm between joints')
  })

  it('does not claim a drawn face is a photograph', () => {
    const placed = [{ surface: 'Floor', product: tile({ id: 'ghost', name: 'Unshot Tile' }) }]
    const honest = buildPrompt({ description: '', hasRoom: false, placed, drawnTiles: ['ghost'] })
    const photographed = buildPrompt({ description: '', hasRoom: false, placed })

    expect(honest).toContain('This tile has no photograph yet')
    expect(honest).not.toContain('Reproduce its colour, veining, pattern, texture and sheen exactly')
    expect(photographed).toContain('Reproduce its colour, veining, pattern, texture and sheen exactly')
  })
})

/* ------------------------------------------------------- the OpenAI request */

const realFetch = globalThis.fetch
let sent: { url: string; body: FormData } | null = null

function stubOpenAi(reply: unknown = { data: [{ b64_json: png.toString('base64') }] }) {
  sent = null
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent = { url: String(url), body: init!.body as FormData }
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
}

const field = (name: string) => String(sent!.body.get(name) ?? '')

afterEach(() => {
  globalThis.fetch = realFetch
  for (const k of ['IMAGE_AI_PROVIDER', 'IMAGE_AI_MODEL', 'IMAGE_AI_QUALITY', 'IMAGE_AI_MEGAPIXELS', 'IMAGE_AI_TIMEOUT_MS', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'IMAGE_AI_SIZE', 'IMAGE_AI_THINKING']) delete process.env[k]
})

const askOpenAi = (
  aspect: Parameters<typeof generateImage>[0]['aspect'] = '16:9',
  images = [ref('tile Salina')],
) => generateImage({ prompt: 'a room', images, aspect })

const withKey = () => {
  process.env.IMAGE_AI_PROVIDER = 'openai'
  process.env.OPENAI_API_KEY = 'sk-test'
}

describe('the OpenAI request', () => {
  it('defaults to GPT Image 2.5 Sunburst at xhigh, without the 1.x-only input_fidelity', async () => {
    withKey()
    stubOpenAi()

    const out = await askOpenAi()

    expect(sent!.url).toBe('https://api.openai.com/v1/images/edits')
    expect(field('model')).toBe('gpt-image-2.5-sunburst')
    /* The 2.5 family's top tier short of max — where a slab's veining survives. */
    expect(field('quality')).toBe('xhigh')
    /* The 2.x docs say to omit it; sending it would risk a 400 on every call. */
    expect(sent!.body.has('input_fidelity')).toBe(false)
    expect(field('moderation')).toBe('low')
    expect(out.provider).toBe('openai')
  })

  it('still asks the 1.x models for high input fidelity', async () => {
    withKey()
    process.env.IMAGE_AI_MODEL = 'gpt-image-1.5'
    stubOpenAi()

    await askOpenAi()

    expect(field('input_fidelity')).toBe('high')
    expect(field('quality')).toBe('high')
  })

  it('sends the references in board order, floor tile first', async () => {
    withKey()
    stubOpenAi()

    await askOpenAi('16:9', [ref('room photo'), ref('tile Salina White'), ref('tile Bruma Beige')])

    const names = sent!.body.getAll('image[]').map((f) => (f as File).name)
    expect(names).toEqual(['01-room-photo.png', '02-tile-salina-white.png', '03-tile-bruma-beige.png'])
  })

  it('matches the output to the room photo shape rather than cropping it', async () => {
    withKey()

    stubOpenAi()
    await askOpenAi('2:3')
    const [w, h] = field('size').split('x').map(Number) as [number, number]
    expect(w % 16).toBe(0)
    expect(h % 16).toBe(0)
    expect(w / h).toBeCloseTo(2 / 3, 1)

    /* Landscape lands on 2048x1152: half again OpenAI's own 1536x1024, and
       still under the 2560x1440 line where sizes turn experimental. */
    stubOpenAi()
    await askOpenAi('16:9')
    expect(field('size')).toBe('2048x1152')

    /* The 1.x models only take three fixed sizes, and get the nearest. */
    process.env.IMAGE_AI_MODEL = 'gpt-image-1.5'
    stubOpenAi()
    await askOpenAi('2:3')
    expect(field('size')).toBe('1024x1536')
  })

  it('keeps every size inside the 2.5 limits, whatever budget is asked for', async () => {
    withKey()
    for (const mp of ['0.1', '2.36', '6', '50']) {
      process.env.IMAGE_AI_MEGAPIXELS = mp
      for (const aspect of ['16:9', '1:1', '2:3'] as const) {
        stubOpenAi()
        await askOpenAi(aspect)
        const [w, h] = field('size').split('x').map(Number) as [number, number]
        expect(w % 16, `${mp}MP ${aspect}`).toBe(0)
        expect(h % 16, `${mp}MP ${aspect}`).toBe(0)
        expect(Math.max(w, h)).toBeLessThanOrEqual(3840)
        expect(w * h).toBeGreaterThanOrEqual(655_360)
        expect(w * h).toBeLessThanOrEqual(8_294_400)
      }
    }
    delete process.env.IMAGE_AI_MEGAPIXELS
  })

  it('honours an explicit model and quality from the environment', async () => {
    withKey()
    process.env.IMAGE_AI_MODEL = 'gpt-image-1-mini'
    process.env.IMAGE_AI_QUALITY = 'medium'
    stubOpenAi()

    await askOpenAi()

    expect(field('model')).toBe('gpt-image-1-mini')
    expect(field('quality')).toBe('medium')
  })

  it('falls back within the 2.5 family when the account cannot use Sunburst', async () => {
    withKey()

    const models: string[] = []
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      models.push(String((init!.body as FormData).get('model')))
      if (models.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'The model does not exist', code: 'model_not_found' } }),
          { status: 404 },
        )
      }
      return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 })
    }) as typeof fetch

    const out = await askOpenAi()

    expect(models).toEqual(['gpt-image-2.5-sunburst', 'gpt-image-2.5-flare'])
    expect(out.model).toBe('gpt-image-2.5-flare')
  })

  it('drops a tuning parameter the model refuses and asks again without it', async () => {
    withKey()

    const seen: string[][] = []
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = init!.body as FormData
      seen.push([...body.keys()].filter((k) => k !== 'image[]'))
      if (seen.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "Unknown parameter: 'moderation'.", param: 'moderation' } }),
          { status: 400 },
        )
      }
      return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 })
    }) as typeof fetch

    await askOpenAi()

    expect(seen).toHaveLength(2)
    expect(seen[0]).toContain('moderation')
    expect(seen[1]).not.toContain('moderation')
    /* Only the refused one goes — quality is never collateral. */
    expect(seen[1]).toContain('quality')
  })

  it('does not retry a timeout, which the app has already stopped waiting for', async () => {
    withKey()
    process.env.IMAGE_AI_TIMEOUT_MS = '20'

    let calls = 0
    globalThis.fetch = ((_u: string | URL | Request, init?: RequestInit) => {
      calls++
      return new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('t'), { name: 'TimeoutError' })))
      })
    }) as typeof fetch

    await expect(askOpenAi()).rejects.toThrow(/took too long/)
    expect(calls).toBe(1)
    delete process.env.IMAGE_AI_TIMEOUT_MS
  })

  it('reports a bad key as itself, without retrying or swapping model', async () => {
    withKey()

    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided' } }), { status: 401 })
    }) as typeof fetch

    await expect(askOpenAi()).rejects.toThrow(/Incorrect API key/)
    expect(calls).toBe(1)
  })

  it('says an account out of credit is out of credit, and does not retry it as a rate limit', async () => {
    withKey()

    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response(JSON.stringify({
        error: { message: 'You exceeded your current quota, please check your plan and billing details.', code: 'insufficient_quota' },
      }), { status: 429 })
    }) as typeof fetch

    const err = await askOpenAi().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ImageAiError)
    expect((err as ImageAiError).message).toMatch(/no credit left/)
    expect((err as ImageAiError).status).toBe(503)
    expect(calls).toBe(1)
  })

  it('shares one time budget across every attempt, starting none it could not finish', async () => {
    withKey()
    /* Under the minimum one attempt needs, so neither a model fallback nor a
       retry may begin after the first answer. */
    process.env.IMAGE_AI_TIMEOUT_MS = '15000'

    let calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response(
        JSON.stringify({ error: { message: 'The model does not exist', code: 'model_not_found' } }),
        { status: 404 },
      )
    }) as typeof fetch
    await expect(askOpenAi()).rejects.toThrow(/does not exist/)
    expect(calls).toBe(1)

    calls = 0
    globalThis.fetch = (async () => {
      calls++
      return new Response(JSON.stringify({ error: { message: 'Server error' } }), { status: 500 })
    }) as typeof fetch
    await expect(askOpenAi()).rejects.toThrow(/Server error/)
    expect(calls).toBe(1)
    delete process.env.IMAGE_AI_TIMEOUT_MS
  })

  it('sends numbers as numbers when there are no references to send', async () => {
    withKey()
    let body: Record<string, unknown> = {}
    let url = ''
    globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
      url = String(u)
      body = JSON.parse(String(init!.body))
      return new Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), { status: 200 })
    }) as typeof fetch

    await generateImage({ prompt: 'a room', images: [], aspect: '2:1', megapixels: 7.37, quality: 'high' })

    expect(url).toBe('https://api.openai.com/v1/images/generations')
    expect(body.output_compression).toBe(100)
    expect(body.n).toBe(1)
    /* A panorama asks for the largest 2:1 the model takes, at the quality asked. */
    expect(body.size).toBe('3824x1904')
    expect(body.quality).toBe('high')
  })

  it('says it is not set up when no key is present', async () => {
    expect(imageAiStatus()).toMatchObject({ configured: false })
    await expect(askOpenAi()).rejects.toBeInstanceOf(ImageAiError)
  })
})

describe('the sizes chosen on the board', () => {
  it('reads sizes however the owner typed them', () => {
    expect(cleanSize('800x800')).toBe('800x800')
    expect(cleanSize(' 800 × 1200 ')).toBe('800x1200')
    expect(cleanSize('600 X 600')).toBe('600x600')
    expect(cleanSize('610.4x800.2')).toBe('610x800')
  })

  it('refuses what is not a tile size', () => {
    for (const bad of ['', 'big', '800', '0x600', '10x10', '9000x600', '-5x20', null, undefined, 42]) {
      expect(cleanSize(bad), String(bad)).toBeNull()
    }
  })

  it('keeps a chosen size on its tile and leaves the others alone', () => {
    const out = placementsFor(['a', 'b', 'c'], { b: '300x600', c: 'rubbish', zzz: '100x100' })
    expect(out).toEqual([
      { surface: 'Floor', productId: 'a' },
      { surface: 'Walls', productId: 'b', size: '300x600' },
      { surface: 'Feature wall', productId: 'c' },
    ])
  })
})

describe('the Nano Banana 2 request', () => {
  type Body = {
    contents: { parts: { text?: string; inline_data?: { mime_type: string } }[] }[]
    generationConfig: { responseModalities: string[]; imageConfig: { aspectRatio: string; imageSize: string }; thinkingConfig?: unknown }
  }
  let call: { url: string; body: Body } | null = null
  const stubGemini = () => {
    call = null
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      call = { url: String(url), body: JSON.parse(String(init!.body)) as Body }
      const reply = { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }] }
      return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
  }
  const withGemini = () => {
    process.env.IMAGE_AI_PROVIDER = 'gemini'
    process.env.GEMINI_API_KEY = 'g-test'
  }

  it('defaults to gemini-3.1-flash-image at 1K, picture only, no billed thinking', async () => {
    withGemini()
    stubGemini()

    const out = await generateImage({ prompt: 'a room', images: [ref('tile Salina')], aspect: '3:2' })

    expect(call!.url).toContain('/models/gemini-3.1-flash-image:generateContent')
    const cfg = call!.body.generationConfig
    expect(cfg.imageConfig).toEqual({ aspectRatio: '3:2', imageSize: '1K' })
    expect(cfg.responseModalities).toEqual(['IMAGE'])
    expect(cfg.thinkingConfig).toBeUndefined()
    expect(out.provider).toBe('gemini')
  })

  it('labels every reference by number before its picture, and gives the brief last', async () => {
    withGemini()
    stubGemini()

    await generateImage({ prompt: 'THE BRIEF', images: [ref('tile layout'), ref('tile Salina White'), ref('tile Bruma Beige')], aspect: '16:9' })

    const parts = call!.body.contents[0]!.parts
    expect(parts.map((p) => p.text ?? `<${p.inline_data!.mime_type}>`)).toEqual([
      'Reference image 1 — tile layout:', '<image/png>',
      'Reference image 2 — tile Salina White:', '<image/png>',
      'Reference image 3 — tile Bruma Beige:', '<image/png>',
      'THE BRIEF',
    ])
  })

  it('sends the tile rulebook as the system instruction, apart from the brief', async () => {
    withGemini()
    stubGemini()

    await generateImage({ prompt: 'THE BRIEF', system: 'THE RULES', images: [ref('tile layout')], aspect: '3:2' })

    const body = call!.body as Body & { systemInstruction?: { parts: { text: string }[] } }
    expect(body.systemInstruction?.parts[0]?.text).toBe('THE RULES')
    expect(body.contents[0]!.parts.at(-1)!.text).toBe('THE BRIEF')
  })

  it('treats IMAGE_AI_THINKING=off as no thinking at all', async () => {
    withGemini()
    process.env.IMAGE_AI_THINKING = 'off'
    stubGemini()
    await generateImage({ prompt: 'a room', images: [ref('tile Salina')], aspect: '3:2' })
    expect(call!.body.generationConfig.thinkingConfig).toBeUndefined()

    process.env.IMAGE_AI_THINKING = 'high'
    await generateImage({ prompt: 'a room', images: [ref('tile Salina')], aspect: '3:2' })
    expect(call!.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' })
  })

  it('asks the nearest ratio it accepts for a 360°', async () => {
    withGemini()
    stubGemini()

    await generateImage({ prompt: 'pano', images: [ref('tile layout')], aspect: '2:1' })

    expect(call!.body.generationConfig.imageConfig.aspectRatio).toBe('16:9')
  })

  it('reports itself as not set up while the key is empty', () => {
    process.env.IMAGE_AI_PROVIDER = 'gemini'
    process.env.GEMINI_API_KEY = ''
    expect(imageAiStatus()).toMatchObject({ configured: false, provider: 'gemini', model: 'gemini-3.1-flash-image' })
  })
})

describe('360° rooms on Nano Banana', () => {
  it('lets Gemini make a 360°, and still refuses the fixed-size 1.x OpenAI models', async () => {
    const { panoramaProblem } = await import('../src/showroom/studioRooms.js')
    process.env.IMAGE_AI_PROVIDER = 'gemini'
    process.env.GEMINI_API_KEY = 'g-test'
    expect(panoramaProblem()).toBeNull()
    process.env.IMAGE_AI_PROVIDER = 'openai'
    process.env.OPENAI_API_KEY = 'sk-test'
    process.env.IMAGE_AI_MODEL = 'gpt-image-1.5'
    expect(panoramaProblem()).toMatch(/Nano Banana \(Gemini\) or an OpenAI gpt-image-2\.x/)
  })
})
