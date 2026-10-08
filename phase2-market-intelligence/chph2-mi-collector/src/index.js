// No fetch, queue, or scheduled collection handler in the Part 1 release.
// A Worker must not silently consume queue messages before ingestion exists.
export default {
  async fetch() {
    return new Response('Not Found', {status: 404});
  },
};
