/*
  Starts the COMPILED server (npm run build first) as production.

    npm run build
    npm run start:prod

  NODE_ENV=production is set here rather than left to whoever starts the
  process: forgetting it would not fail, it would quietly run with development
  behaviour — CORS open to every origin, the QR address guessed from the LAN
  card. A real NODE_ENV in the environment still wins, so a test can say
  otherwise.
*/
process.env.NODE_ENV ||= 'production'

try {
  await import('../dist/server.js')
} catch (err) {
  if (err && err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes('dist')) {
    console.error('The server has not been built. Run:  npm run build')
    process.exit(1)
  }
  throw err
}
