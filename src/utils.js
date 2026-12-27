/**
 * @private
 * @param {*} tree
 * @param {String} [filterExt=null] - Omit to include all files, or filter by
 *  extension, e.g. `'wav'` or `'wav|mp3'`.
 * @param {Boolean} [keepExtension=false] - Keep or remove the file extension
 *  from the keys
 * @returns
 */
export function formatTreeAsUrlMap(tree, filterExt, keepExtension) {
  let map = {};

  if (!('url' in tree)) {
    throw new Error(`Cannot execute 'getTreeAsUrlMap' on ClientPluginFilesystem: Current filesystem configuration does not expose urls. You must define server "options.publicPath" to expose public urls`);
  }

  const regexp = filterExt == null ? null : new RegExp(`\.?${filterExt}$`);

  (function populateMap(node) {
    if (('extension' in node) && (!regexp || regexp.test(node.extension))) {
      let { name, url } = node;

      if (keepExtension === false && node.extension) {
        name = name.slice(0, -node.extension.length);
      }

      map[name] = url;
    }

    if (node.children) {
      node.children.forEach(child => populateMap(child));
    }
  }(tree));

  return map;
}
