import { ClientPlugin } from '@soundworks/core/client.js';
import { isString, isBrowser, counter } from '@ircam/sc-utils';

import { formatTreeAsUrlMap } from './utils.js';

/**
 * Client-side representation of the soundworks' filesystem plugin.
 *
 * The constructor should never be called manually. The plugin will be
 * instantiated when registered in the `pluginManager`
 */
export default class ClientPluginFilesystem extends ClientPlugin {
  #commandPromises = new Map();
  #commandIdGenerator = counter();
  #treeState = null;

  /** @hideconstructor */
  constructor(client, id, options) {
    super(client, id);

    this.options = Object.assign({}, options);
  }

  /** @private */
  async start() {
    await super.start();

    this.#treeState = await this.client.stateManager.attach(`sw:plugin:${this.id}`);

    this.client.socket.addListener(`sw:plugin:${this.id}:ack`, reqId => {
      const { resolve } = this.#commandPromises.get(reqId);
      this.#commandPromises.delete(reqId);

      resolve();
    });

    this.client.socket.addListener(`sw:plugin:${this.id}:err`, (reqId, message) => {
      const { reject } = this.#commandPromises.get(reqId);
      this.#commandPromises.delete(reqId);

      message = `Invalid execution on ClientPluginFileSystem: ${message}`;
      reject(new Error(message));
    });
  }

  /**
   * Return the current filesystem tree.
   * @return {Object}
   */
  getTree() {
    return this.#treeState.get('tree');
  }

  /**
   * Register a callback to execute when a file is created, modified or deleted
   * on the underlying directory. The callback will receive the updated `tree`
   * and the list of `events` describing the modifications made on the tree.
   *
   * @param {Function} callback - Callback function to execute
   * @param {boolean} [executeListener=false] - If true, execute the given
   *  callback immediately.
   * @return {Function} Function that unregister the listener when executed.
   */
  onUpdate(callback, executeListener = false) {
    return this.#treeState.onUpdate(callback, executeListener);
  }

  /**
   * Return the tree as flat map of `<filename, url>`
   *
   * @param {String} [filterExt=null] - Omit to include all files, or filter by
   *  extension, e.g. `'wav'` or `'wav|mp3'`.
   * @param {Boolean} [keepExtension=false] - Keep or remove the file extension
   *  from the keys
   * @return {Object} Map of `<filename, url>`
   */
  getTreeAsUrlMap(filterExt = null, keepExtension = false) {
    const tree = this.#treeState.getUnsafe('tree');
    return formatTreeAsUrlMap(tree, filterExt, keepExtension);
  }

  /**
   * Return a node from the tree matching the given path.
   * @param {String} pathOrUrl - Path of the node to be retrieved, relative to
   *  `options.dirname` or URL of the node.
   * @return {Object}
   */
  findInTree(pathOrUrl) {
    const tree = this.#treeState.getUnsafe('tree');

    if (tree === null) {
      return null;
    }

    let leaf = null;

    // remove leading "./"
    // @todo - improve, this is probably a bit weak
    pathOrUrl = pathOrUrl.replace(/^\.\//, '');

    (function parse(node) {
      if (node.relPath === pathOrUrl || node.url === pathOrUrl) {
        leaf = node;
        return;
      }

      if (node.children) {
        for (let child of node.children) {
          if (leaf !== null) {
            break;
          }

          parse(child);
        }
      }
    }(tree));

    return leaf;
  }

  /**
   * Read a file
   *
   * @param {String} pathname - Pathname, relative to `options.dirname`.
   * @return {Promise<Blob>}
   */
  async readFile(pathname) {
    const node = this.findInTree(pathname);

    if (node === null) {
      throw new Error(`Cannot execute 'readFile' on ClientPluginFilesystem: pathname "${pathname}" not found in file tree`);
    }

    if (node.type === 'directory') {
      throw new Error(`Cannot execute 'readFile' on ClientPluginFilesystem: pathname "${pathname}" is a directory`);
    }

    if (!('url' in node)) {
      throw new Error(`Cannot execute 'readFile' on ClientPluginFilesystem: Set "options.publicPath" on the server to expose file URLs`);
    }

    let { url } = node;

    if (!isBrowser()) {
      const { useHttps, serverAddress, port } = this.client.config.env;
      url = `${useHttps ? 'https' : 'http'}://${serverAddress}:${port}${url}`;
    }

    const res = await fetch(url);
    const blob = await res.blob();

    return blob;
  }

  /**
   * Write a file
   *
   * @param {String} pathname - Pathname, relative to `options.dirname`.
   * @param {String|File|Blob} [data=''] - Content of the file.
   * @return {Promise}
   */
  async writeFile(pathname, data = '') {
    const { promise, resolve, reject } = Promise.withResolvers();
    const reqId = this.#commandIdGenerator();
    this.#commandPromises.set(reqId, { resolve, reject });

    if (isString(data)) {
      this.client.socket.send(`sw:plugin:${this.id}:req`, reqId, {
        action: 'writeFile',
        payload: { pathname, data },
      });
    } else if (data instanceof Blob) {
      const form = new FormData();
      form.append('clientId', this.client.id);
      form.append('token', this.client.token);
      form.append('reqId', reqId);
      form.append(pathname, data);

      // for node we need to build the url
      let url = `/sw/plugin/${this.id}/upload`;

      if (!isBrowser()) {
        const { useHttps, serverAddress, port } = this.client.config.env;
        url = `${useHttps ? 'https' : 'http'}://${serverAddress || '127.0.0.1'}:${port}${url}`;
      }

      try {
        const res =  await fetch(url, { method: 'POST', body: form });

        if (res.status !== 200) {
          const { reject } = this.#commandPromises.get(reqId);
          this.#commandPromises.delete(reqId);

          const message = res.status === 403
            ? `Invalid execution on ClientPluginFileSystem: Operation is not permitted`
            : `Cannot execute 'writeFile' on ClientPluginFilesystem: HTTP request rejected with status code: ${res.status}`;

          reject(new Error(message));
        }
      } catch (err) {
        reject(err);
      }
    } else {
      this.#commandPromises.delete(reqId);
      reject(new TypeError(`Cannot execute 'writeFile' on ClientPluginFilesystem: argument 1 must be a String, a File or a Blob instance`));
    }

    return promise;
  }

  /**
   * Create a directory
   *
   * @param {String} pathname - Path of the directory, relative to `options.dirname`.
   * @return {Promise}
   */
  mkdir(pathname) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const reqId = this.#commandIdGenerator();
    this.#commandPromises.set(reqId, { resolve, reject });

    this.client.socket.send(`sw:plugin:${this.id}:req`, reqId, {
      action: 'mkdir',
      payload: { pathname },
    });

    return promise;
  }

  /**
   * Rename a file or directory
   *
   * @param {String} oldPath - Current pathname, relative to `options.dirname`.
   * @param {String} newPath - New pathname, relative to `options.dirname`.
   * @return {Promise}
   */
  rename(oldPath, newPath) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const reqId = this.#commandIdGenerator();
    this.#commandPromises.set(reqId, { resolve, reject });

    this.client.socket.send(`sw:plugin:${this.id}:req`, reqId, {
      action: 'rename',
      payload: { oldPath, newPath },
    });

    return promise;
  }

  /**
   * Delete a file or directory
   *
   * @param {String} pathname - Pathname, relative to `options.dirname`.
   * @return {Promise}
   */
  rm(pathname) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const reqId = this.#commandIdGenerator();
    this.#commandPromises.set(reqId, { resolve, reject });

    this.client.socket.send(`sw:plugin:${this.id}:req`, reqId, {
      action: 'rm',
      payload: { pathname },
    });

    return promise;
  }
}
