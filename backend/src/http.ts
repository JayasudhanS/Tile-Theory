import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { ZodError, type ZodType } from 'zod'

/*
  Shared HTTP plumbing: typed errors, one error shape, and validation helpers.

  The owner is mid-conversation with a client when things fail, so an error must
  be short, specific and never a stack trace — the frontend surfaces the message
  directly.
*/

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export const notFound = (what = 'Not found') => new ApiError(404, what)
export const badRequest = (why: string) => new ApiError(400, why)

/** Wraps async handlers so a rejected promise reaches the error middleware. */
export function route(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    void Promise.resolve(handler(req, res, next)).catch(next)
  }
}

/**
 * Reads a route parameter, failing loudly if the route and the handler disagree.
 * Express types params loosely; this keeps strict index checking switched on
 * without scattering casts through every handler.
 */
export function param(req: Request, name: string): string {
  const value = req.params[name]
  if (typeof value !== 'string' || value.length === 0) {
    throw badRequest(`Missing ${name} in the request path`)
  }
  return value
}

/** Validates and narrows a request body; throws a 400 listing the bad fields. */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  try {
    return schema.parse(body)
  } catch (err) {
    if (err instanceof ZodError) {
      const detail = err.issues
        .map((e) => `${e.path.join('.') || 'body'}: ${e.message}`)
        .join('; ')
      throw badRequest(detail)
    }
    throw err
  }
}

/*
  Errors raised by Express's own body parser (and other `http-errors`) carry a
  `status` and a safe `expose` flag. Without this they all fell through to the
  500 below — so a client that sent a broken JSON body was told the SERVER had
  failed, and the log filled with stack traces for something that was never a
  server fault.
*/
function clientFault(err: unknown): { status: number; message: string } | null {
  if (typeof err !== 'object' || err === null) return null
  const e = err as { status?: unknown; statusCode?: unknown; type?: unknown; expose?: unknown }
  const status = typeof e.status === 'number' ? e.status : typeof e.statusCode === 'number' ? e.statusCode : 0
  if (status < 400 || status >= 500) return null
  if (e.type === 'entity.parse.failed') return { status: 400, message: 'The request body is not valid JSON.' }
  if (e.type === 'entity.too.large') return { status: 413, message: 'The request body is too large.' }
  if (e.type === 'encoding.unsupported' || e.type === 'charset.unsupported') {
    return { status: 415, message: 'That text encoding is not supported.' }
  }
  return e.expose === true ? { status, message: (err as Error).message } : { status, message: 'The request could not be processed.' }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  const fault = clientFault(err)
  if (fault) {
    res.status(fault.status).json({ error: fault.message })
    return
  }
  /* A real server fault: said with enough context to find it (what was asked,
     by whom) and never sent to the caller, who gets a plain sentence. */
  console.error(`[unhandled] ${req.method} ${redactUrl(req.originalUrl)} user=${req.user?.id ?? 'anonymous'}`, err)
  res.status(500).json({ error: 'Something went wrong on the Tile Theory server.' })
}

/* Query values that must never reach a log, however a client came to send them. */
const SENSITIVE_QUERY = /([?&](?:token|password|pass|secret|key|apikey|api_key|code|auth|authorization)=)[^&#]*/gi
export const redactUrl = (url: string): string => url.replace(SENSITIVE_QUERY, '$1[redacted]')

/** Terse request log — enough to debug a showroom without drowning in noise. */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const started = Date.now()
  res.on('finish', () => {
    const ms = Date.now() - started
    if (res.statusCode >= 400 || ms > 500) {
      console.log(`${req.method} ${redactUrl(req.originalUrl)} → ${res.statusCode} ${ms}ms`)
    }
  })
  next()
}
