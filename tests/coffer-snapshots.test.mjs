import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketSnapshots,describeMarketSnapshot} from '../storefront/coffer-snapshots.mjs';

test('same asset shares requests and publishes one state for the tape and desk', async () => {
  const updated = [];
  let clock = 100_000, price = 100, calls = 0, fail = false;
  const market = createMarketSnapshots(async () => {
    calls++;
    if (fail) throw Error('upstream down');
    return {source:'Jupiter Perps', observedAt:clock, data:{price}};
  }, asset => updated.push([asset, market.view(asset)]), () => clock);
  const first = market.refresh('SOL');
  assert.equal(market.refresh('SOL'), first);
  await first;
  assert.equal(calls, 1);
  assert.equal(updated[0][1].price, '$100.00');
  assert.equal(market.view('BTC').status, 'loading');
  await market.refresh('SOL');
  assert.equal(calls, 1);
  clock += 12_000; price = 113;
  await market.refresh('SOL');
  assert.equal(updated.at(-1)[1].price, '$113.00');
  assert.equal(market.view('SOL').status, 'fresh');
  clock += 12_000; fail = true;
  await market.refresh('SOL');
  assert.equal(market.view('SOL').status, 'stale');
  assert.match(describeMarketSnapshot(market.view('SOL')).note, /^Stale/);
  assert.equal(market.view('SOL').price, '$113.00');
  await market.refresh('BTC');
  assert.equal(market.view('BTC').status, 'unavailable');
  clock += 3_000; fail = false;
  await market.refresh('SOL');
  assert.equal(market.view('SOL').status, 'fresh');
  clock += 30_000;
  assert.equal(market.view('SOL').status, 'stale');
});

test('rejects wrong venue, invalid timestamps and out-of-order observations', async () => {
  let clock = 100_000, result;
  const market = createMarketSnapshots(() => result, () => {}, () => clock);
  const replay = async (r) => { clock += 12_000; result = r; await market.refresh('ETH'); };
  await replay({source:'other', observedAt:1, data:{price:100}});
  assert.equal(market.view('ETH').status, 'unavailable');
  await replay({source:'Jupiter Perps', observedAt:1e30, data:{price:100}});
  assert.equal(market.view('ETH').status, 'unavailable');
  await replay({source:'Jupiter Perps', observedAt:100_000, data:{price:100}});
  await replay({source:'Jupiter Perps', observedAt:90_000, data:{price:90}});
  assert.equal(market.view('ETH').status, 'stale');
  assert.equal(market.view('ETH').price, '$100.00');
});
