import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { ethers } from 'ethers';

// Exercise browser modules offline with injected RPC, wallet and hook boundaries.
function load(file, modules) {
  const source = readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(name => modules[name] ?? {}, exports);
  return exports;
}

test('sparse buckets retain tick positions without changing proof order', async () => {
  const z = ethers.ZeroHash;
  const contract = {
    bucketHandles: async () => ['0xAB', '0xCD'],
    getBuckets: async id => {
      assert.equal(id, 7);
      return [[z, '0xCD', z], ['0xAB', z, z]];
    },
  };
  const fhe = load('lib/fhe', { ethers: { ethers: { ...ethers, Contract: class { constructor() { return contract; } } } } });
  const sdk = { decryption: { decryptPublicValues: async handles => {
    assert.deepEqual(handles, ['0xAB', '0xCD']);
    return { clearValues: { '0xcd': 4n, '0xab': 2n }, decryptionProof: '0x01' };
  } } };
  const result = await fhe.decryptBuckets(sdk, 7);
  assert.deepEqual(result.handles, ['0xAB', '0xCD']);
  assert.deepEqual(result.buys, [0n, 4n, 0n]);
  assert.deepEqual(result.sells, [2n, 0n, 0n]);
  contract.getBuckets = async () => [['0xEE'], ['0xAB']];
  await assert.rejects(fhe.decryptBuckets(sdk, 7), /missing/i);
});
const pair = { asset: 'A', paymentToken: 'B', orderCount: 0 };
function auction(session, values = {}) {
  const slots = [];
  let i;
  const react = {
    useEffect() {},
    useRef(initial) { return slots[i++] ??= { current: initial }; },
    useState(initial) {
      const index = i++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], next => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next;
      }];
    },
  };
  const contract = {
    interface: { hasFunction: name => name === 'getDemand' },
    getDemand: async () => [4n, 4n],
  };
  const { useAuction } = load('components/useAuction', {
    react, ethers: { ethers: { Contract: class { constructor() { return contract; } } } },
    '../lib/demo': { demo: { contracts: { session: 'legacy' } } },
    '../lib/chain': { SESSION_ADDR: 'current', ACME_ADDR: 'A', CUSDC_MOCK: 'B' },
    '../lib/session': { readBucketHandles: async id => [id], ...session },
    '../lib/fhe': { makeSdk: () => ({ decryption: { decryptValues: async () => values } }) },
  });
  return () => { i = 0; return useAuction({ address: 'maker' }); };
}

test('late session reads cannot overwrite a newer selection', async () => {
  const slow = Promise.withResolvers();
  const render = auction({ readSessionInfo: async id => id === 1 ? slow.promise : { ...pair, id } });
  const a = render();
  const first = a.load(1);
  await a.load(2);
  slow.resolve({ ...pair, id: 1 });
  await first;
  assert.equal(render().sid, 2);
  assert.equal(render().info.id, 2);
  assert.deepEqual(render().handles, [2]);
});

test('exclusive runs cannot double-execute within the same tick', async () => {
  const slow = Promise.withResolvers();
  let count = 0;
  const render = auction({});
  const a = render();
  const first = a.run("one", async () => { count++; await slow.promise; }, true);
  await a.run("two", async () => { count++; }, true);
  assert.equal(count, 1);
  // Non-exclusive runs stay concurrent even while an exclusive run is in flight.
  await a.run("read", async () => { count++; });
  assert.equal(count, 2);
  slow.resolve();
  await first;
  // After the exclusive run finishes, the next exclusive run proceeds.
  await a.run("three", async () => { count++; }, true);
  assert.equal(count, 3);
});

async function verifySell(size, price) {
  const render = auction({ readSessionInfo: async () => ({
    ...pair, phase: 2, clearingTick: 1, clearingPrice: price, clearedVolume: 1n, fillBpsSell: 2500n,
  }) }, { '0xab': 1n });
  await render().load(1);
  const a = render();
  a.drafts[a.key(0)] = { side: 'sell', tick: 1, lots: 10n };
  await a.verify({ id: 0, size, claimed: true, cancelled: false });
  assert.equal(render().error, null);
  return render().fills[a.key(0)];
}

test('accepted size can be returned under a lowercase handle', async () => {
  assert.equal(await verifySell('0xAB', 4n), true);
});
test('sell fill requires positive cash after rounding down at clearing price', async () => {
  assert.equal(await verifySell('0xab', 3n), false);
  assert.equal(await verifySell('0xab', 4n), true);
});
