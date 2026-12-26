// Each provider owns its own registry. A stale disposer must never evict a new client.
export const installations = <Host extends object, Client extends object>() => {
  const active = new WeakMap<Host, Client>();
  return {
    get: (host: Host) => active.get(host),
    release(host: Host, client: Client) {
      return active.get(host) === client && active.delete(host);
    },
    set(host: Host, client: Client) {
      active.set(host, client);
    },
  };
};
