export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'xlsx') {
    return {
      url: new URL('./xlsx-stub.mjs', import.meta.url).href,
      shortCircuit: true
    };
  }
  return nextResolve(specifier, context);
}
