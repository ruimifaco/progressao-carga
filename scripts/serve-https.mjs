import { createReadStream, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:https'
import { extname, resolve, sep } from 'node:path'

const [cert = '.certs/server.pem', key = '.certs/server-key.pem', port = '8443'] = process.argv.slice(2)
const dist = resolve('dist')
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

statSync(resolve(dist, 'index.html'))
createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }

  let file
  try {
    const path = decodeURIComponent(new URL(request.url, 'https://localhost').pathname)
    file = resolve(dist, path === '/' ? 'index.html' : `.${path}`)
    if (!file.startsWith(dist + sep) || !statSync(file).isFile()) throw new Error()
  } catch {
    response.writeHead(404).end()
    return
  }

  response.writeHead(200, {
    'Content-Type': types[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  })
  if (request.method === 'HEAD') response.end()
  else createReadStream(file).pipe(response)
}).listen(Number(port), '0.0.0.0', () => {
  console.log(`Abra https://<IP do computador>:${port}/ no iPhone.`)
})
