// A minimal Host-side Cordis stand-in for unit tests. It enforces the inject
// guard at the two seams this plugin reads: a top-level service must be
// declared, and `connection:authentication` must be declared separately.

/**
 * @param {Record<string, object>} services - service instances by name.
 * @param {string[]} [injected] - names the fake plugin declared in `inject`.
 * @returns {object} guarded context.
 */
export function makeHostContext(services, injected = Object.keys(services)) {
  const guarded = {};
  for (const [name, service] of Object.entries(services)) {
    guarded[name] =
      name === 'connection'
        ? new Proxy(service, {
            get(target, property, receiver) {
              if (
                property === 'authentication' &&
                !injected.includes('connection:authentication')
              ) {
                throw new Error('cannot get property "connection.authentication" without inject "connection:authentication"');
              }
              return Reflect.get(target, property, receiver);
            },
          })
        : service;
  }
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property === 'symbol') return undefined;
        if (!injected.includes(property)) {
          throw new Error(`cannot get property "${String(property)}" without inject`);
        }
        return guarded[property];
      },
    },
  );
}
