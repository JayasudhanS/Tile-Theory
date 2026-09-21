import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { ZodError, type ZodSchema } from 'zod'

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
export function parseBody<T>(schema: ZodSchema<T>, body: unknown): T {
  try {
    return schema.parse(body)
  } catch (err) {
    if (err instanceof ZodError) {
      const detail = err.errors
        .map((e) => `${e.path.join('.') || 'body'}: ${e.message}`)
        .join('; ')
      throw badRequest(detail)
    }
    throw err
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  console.error('[unhandled]', err)
  res.status(500).json({ error: 'Something went wrong on the HYBRID server.' })
}

/** Terse request log — enough to debug a showroom without drowning in noise. */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const started = Date.now()
  res.on('finish', () => {
    const ms = Date.now() - started
    if (res.statusCode >= 400 || ms > 500) {
      console.log(`${req.method} ${req.originalUrl} → ${res.statusCode} ${ms}ms`)
    }
  })
  next()
}
