import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';

const publicPages = new Set(['/', '/examples', '/help', '/privacy', '/terms']);
const servicePath = pathname => /^\/(api|internal)(?:\/|$)/i.test(pathname);

// Public HTML and assets never need Passport, a session lookup, or an AI call.
export function serveFrontend(app, directory) {
  const index = path.join(directory, 'index.html');
  if (!existsSync(index)) { return; }
  const assets = express.static(directory, {
    index: false, redirect: false,
    setHeaders(res, file) {
      if (path.dirname(file) === path.join(directory, 'assets')) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  });
  app.use((req, res, next) => servicePath(req.path) ? next() : assets(req, res, next));
  app.get('/{*path}', (req, res, next) => {
    if (servicePath(req.path) || path.extname(req.path)) { return next(); }
    res.set('Cache-Control', 'no-cache');
    const pathname = req.path.length > 1 ? req.path.replace(/\/+$/, '') : '/';
    if (!publicPages.has(pathname)) { res.set('X-Robots-Tag', 'noindex, nofollow'); }
    const publicFile = path.join(directory, '_pages', pathname.slice(1) + '.html');
    const appShell = path.join(directory, '_pages', 'app.html');
    const examplesView = pathname === '/examples' && req.query.view && req.query.view !== 'overview';
    const file = publicPages.has(pathname) && !examplesView ? (pathname === '/' ? index : publicFile) : appShell;
    res.sendFile(existsSync(file) ? file : index);
  });
}
