const normalize = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function verifyIdentity(actual, expected) {
  if (!expected) return;
  if (!expected.author || !actual.author || normalize(actual.title) !== normalize(expected.title) || normalize(actual.author) !== normalize(expected.author)) {
    const error = new Error('The alternate source does not match the book and author.');
    error.permanent = true; error.identityMismatch = true; throw error;
  }
}
async function searchSources(query, signal, fetchResource) {
  const providers = [
    { id: 'chikari', origin: 'https://chikari.moe', endpoint: '/api/novels/search?' + new URLSearchParams({ q: query, limit: '50' }),
      parse: data => { if (!Array.isArray(data)) throw new Error('Invalid Chikari search response.'); return data.filter(n => (!n.medium || n.medium === 'novel') && n.title && n.slug).map(n => ({ title: n.title, slug: n.slug, path: '/novels/' + encodeURIComponent(n.slug), cover: n.cover_url, count: n.chapter_count })); } },
    { id: 'quicknovel-novelbin', origin: 'https://novelping.com', endpoint: '/api-web/novels?' + new URLSearchParams({ limit: '50', page: '1', status: 'all', sort: 'SEARCH_KEYWORD', genre: 'ALL', keyword: query }),
      parse: data => { if (!Array.isArray(data?.items)) throw new Error('Invalid NovelBin search response.'); return data.items.filter(n => n.novel_name && n.novel_id).map(n => ({ title: n.novel_name, slug: n.novel_id, path: '/novel/' + encodeURIComponent(n.novel_id), author: n.novel_author, cover: 'https://images.novelarrow.com/novel_164_245/' + encodeURIComponent(n.novel_id) + '.jpg' })); } },
  ];
  const responses = await Promise.allSettled(providers.map(async provider => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 10_000);
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const data = await fetchResource(provider.origin + provider.endpoint, { signal: controller.signal, responseType: 'json', timeoutMs: 8000, queueTimeoutMs: 3000 });
      return provider.parse(data).map(novel => ({ id: provider.id + ':' + novel.slug, title: novel.title,
        sources: [{ url: provider.origin + novel.path, domain: new URL(provider.origin).hostname, provider: provider.id, author: novel.author || '', info: novel.count ? novel.count + ' chapters' : '', coverUrl: novel.cover || null }] }));
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }));
  const successful = responses.filter(r => r.status === 'fulfilled');
  if (!successful.length) throw responses[0].reason;
  return successful.flatMap(r => r.value);
}
module.exports = { searchSources, normalize, verifyIdentity };
