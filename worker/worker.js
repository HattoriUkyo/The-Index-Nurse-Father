export default {
  async fetch(req, env) {
    if (new URL(req.url).pathname !== '/whitelist') return new Response(null, { status: 404 });
    if (req.headers.get('x-api-key') !== env.API_KEY) return new Response(null, { status: 401 });

    if (req.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id FROM ids').all();
      return Response.json({ ids: results.map((r) => r.id) });
    }

    if (req.method === 'POST') {
      const { action, ids } = await req.json();
      const sql = action === 'add'
        ? 'INSERT OR IGNORE INTO ids (id) VALUES (?)'
        : 'DELETE FROM ids WHERE id = ?';
      const changed = [];
      for (const id of ids) {
        const result = await env.DB.prepare(sql).bind(id).run();
        if (result.meta.changes) changed.push(id);
      }
      return Response.json({ changed });
    }

    return new Response(null, { status: 405 });
  },
};