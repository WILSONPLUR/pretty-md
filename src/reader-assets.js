const ASSET_PATH = /^\/assets\/(?:app|chunk)-[A-Z0-9]+\.js$/i;
const headers = {
  'content-type': 'text/javascript;charset=utf-8',
  'cache-control': 'public, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
};
const keyFor = path => `reader-assets/${path.slice('/assets/'.length)}`;

export function createReaderAssets(assets) {
  const retained = new WeakMap();

  // Retain the whole graph before issuing a page, including chunks its reader
  // may first request after a deployment. Public code has no document TTL.
  function retain(bucket) {
    if (!bucket) return Promise.resolve();
    if (!retained.has(bucket)) {
      const pending = (async () => {
        const entries = Object.entries(assets);
        for (let i = 0; i < entries.length; i += 6) {
          await Promise.all(entries.slice(i, i + 6).map(([path, body]) =>
            bucket.put(keyFor(path), body, { httpMetadata: {
              contentType: headers['content-type'], cacheControl: headers['cache-control'],
            } }),
          ));
        }
      })().catch(() => {
        retained.delete(bucket);
        throw new Error('Unable to retain reader assets. Please retry.');
      });
      retained.set(bucket, pending);
    }
    return retained.get(bucket);
  }

  async function response(path, method, bucket) {
    if (!['GET', 'HEAD'].includes(method) || !ASSET_PATH.test(path)) return null;
    let body;
    if (Object.hasOwn(assets, path)) body = assets[path];
    else {
      const object = await bucket?.get(keyFor(path));
      if (!object) return null;
      body = method === 'HEAD' ? null : await object.text();
    }
    return new Response(method === 'HEAD' ? null : body, { headers });
  }

  return { retain, response };
}
