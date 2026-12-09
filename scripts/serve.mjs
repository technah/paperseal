import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {realpath, stat} from 'node:fs/promises';
import {resolve, relative, isAbsolute, extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)));
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.pdf':'application/pdf','.wasm':'application/wasm','.ttf':'font/ttf','.woff2':'font/woff2'};
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port');
const server = createServer(async (req, res) => {
  if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405, {Allow:'GET, HEAD'}).end(); return;}
  try {
    const url = new URL(req.url,'http://localhost');
    const name = decodeURIComponent(url.pathname);
    const filename = await realpath(resolve(root, '.' + (name.endsWith('/') ? name+'index.html' : name)));
    const subpath = relative(root,filename);
    if (subpath.startsWith('..') || isAbsolute(subpath)) {res.writeHead(403).end(); return;}
    const info = await stat(filename);
    if (!info.isFile()) {res.writeHead(404).end(); return;}
    res.writeHead(200, {'Content-Type':mime[extname(filename)] || 'application/octet-stream','Content-Length':info.size,'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
    if (req.method === 'HEAD') res.end();
    else createReadStream(filename).on('error', () => res.destroy()).pipe(res);
  } catch {res.writeHead(404).end();}
});
server.listen(port,'127.0.0.1', () => console.log('Paperseal running at http://127.0.0.1:' + server.address().port + '/'));
