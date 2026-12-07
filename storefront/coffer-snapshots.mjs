const priceFormat = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 4,
});
const freshFor = 30_000;
const refetchAfter = 12_000;
const failureCooldown = 3_000;

export function createMarketSnapshots(load, onChange, now = Date.now) {
  const entries = new Map();
  function view(asset) {
    const entry = entries.get(asset);
    if (!entry) return { status: 'loading' };
    if (!entry.snapshot) return { status: entry.request ? 'loading' : 'unavailable' };
    const age = now() - entry.completed;
    return {
      ...entry.snapshot,
      status: entry.failed || age >= freshFor ? 'stale' : 'fresh',
    };
  }
  function refresh(asset) {
    let entry = entries.get(asset);
    if (!entry) entries.set(asset, entry = {});
    if (entry.request) return entry.request;
    if (now() - entry.completed < (entry.failed ? failureCooldown : refetchAfter)) {
      return Promise.resolve();
    }
    entry.request = Promise.resolve().then(() => load(asset)).then(result => {
      const price = Number(result.data?.price);
      const time = new Date(Number(result.observedAt));
      if (result.source !== 'Jupiter Perps' || !Number.isFinite(price) ||
          price <= 0 || !Number.isFinite(time.getTime()) || time.getTime() <= 0) {
        throw Error('Invalid snapshot');
      }
      if (entry.snapshot && time.getTime() < entry.snapshot.observedAt) {
        throw Error('Older snapshot');
      }
      entry.snapshot = { price: priceFormat.format(price), observedAt: time.getTime() };
      entry.failed = false;
    }).catch(() => {
      entry.failed = true;
    }).finally(() => {
      entry.completed = now();
      entry.request = null;
      onChange(asset);
    });
    return entry.request;
  }
  return { view, refresh };
}

export function describeMarketSnapshot({status, price, observedAt}) {
  if (status === 'loading') return { price: 'Loading…', note: 'Awaiting Jupiter' };
  if (status === 'unavailable') return { price: 'Unavailable', note: 'No Jupiter snapshot' };
  const time = new Date(observedAt).toLocaleTimeString();
  return { price, note: (status === 'stale' ? 'Stale · last fetched ' : 'Fetched ') + time };
}
