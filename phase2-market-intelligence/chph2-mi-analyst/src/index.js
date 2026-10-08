// Workers AI is bound for future use, but there is intentionally no inference path.
// Part 3 must add reviewed evidence-only inference and quota enforcement first.
export default {
  async fetch() {
    return new Response('Not Found', {status: 404});
  },
};
