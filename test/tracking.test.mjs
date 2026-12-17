import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { ChopTracker } = await server.ssrLoadModule('/src/chopTracker.ts');

function blade() {
  const tracker = new ChopTracker();
  const slot = tracker.slots[0];
  const joint = { x: 0.5, y: 0.5, visibility: 1 };
  let now = 100;
  const sample = (x, gap = 33) => {
    now += gap;
    return tracker.updateArmBlade(slot, 0, joint, joint, { ...joint, x: 1 - x }, now, now / 1000, 1.6);
  };
  return { slot, sample };
}

test('a wrist sweep cuts exactly along its visible path', () => {
  const { slot, sample } = blade();
  assert.equal(sample(0.25), null);
  for (let i = 1; i <= 10; i++) {
    const prev = slot.x;
    const cut = sample(0.25 + 0.05 * i);
    assert.equal(cut.x1, prev);
    assert.equal(cut.x2, slot.x);
    assert.equal(cut.x2, slot.trail.at(-1).x);
    assert.ok(cut.x2 > prev);
  }
});

test('noise, one-frame spikes and reacquisition do not slash across the screen', () => {
  const { slot, sample } = blade();
  for (let i = 0; i < 20; i++) assert.equal(sample(i % 2 ? 0.505 : 0.495), null);
  assert.equal(sample(0.92), null);
  assert.ok(Math.abs(slot.x - 0.5) < 0.01);
  assert.equal(sample(0.5), null);
  assert.equal(sample(0.16, 200), null);
  assert.equal(slot.trail.length, 1);
});
