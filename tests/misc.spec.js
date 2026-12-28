import { describe, it, beforeEach, afterEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

import { delay } from '@ircam/sc-utils';
import { assert } from 'chai';
import express from 'express';
import fileUpload from 'express-fileupload';

import { Server } from '@soundworks/core/server.js';
import { Client } from '@soundworks/core/client.js';
import { configureHttpRouter } from '@soundworks/helpers/server.js';
import ServerFilesystemPlugin from '../src/ServerPluginFilesystem.js';
import ClientFilesystemPlugin from '../src/ClientPluginFilesystem.js';

import config from './config.js';

describe(`[client] PluginFilesystem`, () => {
  const testFile = path.join('tests', 'assets', 'my-file.json');
  const fileData = { a: true }

  beforeEach(async () => {
    // clean test files
    [
      path.join('tests', 'assets'),
    ].forEach(testDir => {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true });
      }
    });

    // create test file
    fs.mkdirSync('tests/assets');
    fs.writeFileSync(testFile, JSON.stringify(fileData));
  });

  afterEach(async () => {
    fs.rmSync(path.join('tests', 'assets'), { recursive: true });
  });

  // cf. https://github.com/collective-soundworks/soundworks-plugin-filesystem/issues/10
  it(`should be able to stop client after server`, async () => {
    // launch server
    const server = new Server(config);
    server.pluginManager.register('filesystem', ServerFilesystemPlugin, {
      dirname: 'tests/assets',
      publicPath: 'public',
    });
    await server.start();

    const client = new Client({ role: 'test', ...config });
    client.pluginManager.register('filesystem', ClientFilesystemPlugin)
    await client.start();

    await delay(500);

    await server.stop();
    await client.stop();
  });
});

// cf. https://github.com/collective-soundworks/soundworks-plugin-filesystem/issues/12
describe(`[client] PluginFilesystem - upload`, () => {
  let server = null;
  let client = null;

  async function start() {
    await server.start();
    await client.start();
    // on macOS, a file written right after start is sometimes missed by the watcher
    await delay(100);
  }

  // the form is already parsed on the router, e.g. by the application, or by an older
  // copy of the plugin (< 5.1.4) installed in the dependencies of another plugin
  async function startWithParser(options) {
    server.router = express();
    server.router.use(fileUpload(options));

    server.pluginManager.register('filesystem', ServerFilesystemPlugin, { dirname: 'tests/assets' });
    client.pluginManager.register('filesystem', ClientFilesystemPlugin);

    await start();

    return client.pluginManager.get('filesystem');
  }

  beforeEach(() => {
    fs.rmSync(path.join('tests', 'assets'), { recursive: true, force: true });

    server = new Server(config);
    client = new Client({ role: 'test', ...config });
  });

  afterEach(async () => {
    await client.stop();
    await server.stop();

    fs.rmSync(path.join('tests', 'assets'), { recursive: true });
  });

  [
    {},
    { useTempFiles: true, tempFileDir: path.join('tests', 'assets', '.tmp') },
  ].forEach(options => {
    it(`should work if form is already parsed on the router - fileUpload(${JSON.stringify(options)})`, { timeout: 5000 }, async () => {
      const filesystem = await startWithParser(options);
      await filesystem.writeFile('my-file.txt', new Blob(['coucou']));

      const txt = fs.readFileSync('tests/assets/my-file.txt');
      assert.equal(txt, 'coucou');

      if (options.useTempFiles) {
        assert.isEmpty(fs.readdirSync(options.tempFileDir));
      }
    });
  });

  it(`should not write a file truncated by the limits defined on the router`, { timeout: 5000 }, async () => {
    const filesystem = await startWithParser({ limits: { fileSize: 3 } });
    let message = null;

    try {
      await filesystem.writeFile('my-file.txt', new Blob(['coucou']));
    } catch (err) {
      message = err.message;
    }

    assert.include(message, 'exceeds the size limit');
    assert.isFalse(fs.existsSync('tests/assets/my-file.txt'));
  });

  [true, false].forEach(hasRouter => {
    it(`should work with several instances of the plugin - server.router: ${hasRouter}`, { timeout: 5000 }, async () => {
      if (hasRouter) {
        configureHttpRouter(server);
      }

      ['a', 'b'].forEach(id => {
        server.pluginManager.register(id, ServerFilesystemPlugin, {
          dirname: `tests/assets/${id}`,
          publicPath: id,
        });
        client.pluginManager.register(id, ClientFilesystemPlugin);
      });

      await start();

      for (const id of ['a', 'b']) {
        const filesystem = await client.pluginManager.get(id);
        await filesystem.writeFile('my-file.txt', new Blob([`coucou ${id}`]));

        const txt = fs.readFileSync(`tests/assets/${id}/my-file.txt`);
        assert.equal(txt, `coucou ${id}`);

        // the file is served by the static route of the instance
        const blob = await filesystem.readFile('my-file.txt');
        assert.equal(await blob.text(), `coucou ${id}`);
      }
    });
  });
});
