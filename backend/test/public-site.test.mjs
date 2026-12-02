import { expect } from 'chai';
import request from 'supertest';
import session from 'express-session';
import { createHmac } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.mjs';
import { settings } from '../src/config.mjs';

describe('public pages independent of login infrastructure', () => {
  let directory;
  before(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'classmate-public-test-'));
    await mkdir(path.join(directory, 'assets'));
    await mkdir(path.join(directory, 'samples'));
    await mkdir(path.join(directory, '_pages'));
    await writeFile(path.join(directory, '_pages', 'help.html'), '<html><title>Help</title><h1>Public help without JavaScript</h1></html>');
    await writeFile(path.join(directory, '_pages', 'app.html'), '<html><div id="root"></div><title>Workspace shell</title></html>');
    await writeFile(path.join(directory, 'index.html'), '<!doctype html><html><title>Classmate</title><div id="root"></div></html>');
    await writeFile(path.join(directory, 'assets', 'entry-123.js'), 'export const publicPage=true;');
    await writeFile(path.join(directory, 'samples', 'example.pdf'), '%PDF-test-sample');
  });
  after(async () => { await rm(directory, { recursive: true }); });
  it('serves public pages and assets without reading even a valid existing session cookie', async () => {
    let lookups = 0;
    const store = new session.MemoryStore();
    store.get = (_id, callback) => { lookups++; callback(null, null); };
    const app = createApp({ frontendDirectory: directory, sessionStore: store });
    const signed = 'public-session.' + createHmac('sha256', settings.sessionSecret).update('public-session').digest('base64').replace(/=+$/, '');
    const cookie = `classmate.sid=${encodeURIComponent('s:' + signed)}`;
    for (const route of ['/', '/examples', '/examples?view=quiz', '/help', '/privacy', '/terms']) {
      const response = await request(app).get(route).set('Cookie', cookie).expect(200).expect('Content-Type', /html/);
      expect(response.headers['set-cookie']).to.equal(undefined);
      expect(response.headers['cache-control']).to.equal('no-cache');
    }
    await request(app).get('/assets/entry-123.js').set('Cookie', cookie).expect(200).expect('Cache-Control', 'public, max-age=31536000, immutable');
    await request(app).get('/samples/example.pdf').set('Cookie', cookie).expect(200).expect('Content-Type', /pdf/);
    expect(lookups).to.equal(0);
    await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401).expect('Content-Type', /json/);
    expect(lookups).to.equal(1);
  });
  it('preserves private API boundaries, missing assets, and client deep links', async () => {
    const app = createApp({ frontendDirectory: directory });
    await request(app).get('/api/books').expect(401).expect('Content-Type', /json/);
    await request(app).get('/API/books').expect(401).expect('Content-Type', /json/);
    await request(app).get('/api/unknown').expect(404).expect('Content-Type', /json/);
    await request(app).get('/internal/unknown').expect(404).expect('Content-Type', /json/);
    await request(app).get('/INTERNAL/unknown').expect(404).expect('Content-Type', /json/);
    await request(app).get('/assets/missing.js').expect(404);
    await request(app).get('/notes/add?from=example').expect(200).expect('Content-Type', /html/).expect('X-Robots-Tag', 'noindex, nofollow');
    const help = await request(app).get('/help').expect(200);
    expect(help.text).to.contain('Public help without JavaScript');
    const practice = await request(app).get('/examples?view=quiz').expect(200);
    expect(practice.text).to.contain('Workspace shell');
    // The public /samples asset directory must not redirect the /examples route.
    await request(app).get('/examples').expect(200);
  });
});
