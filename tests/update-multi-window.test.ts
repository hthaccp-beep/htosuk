import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startSafeUpdates, FORCE_SECONDS, type UpdateState} from '../app/htos/safe-updates.ts';

const flush = async (rounds = 20) => { for (let i = 0; i < rounds; i++) await Promise.resolve(); };
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200; i++) { if (condition()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.fail('Windows did not settle');
};

/** Two HTOS windows on one device: one service worker, one message bus between windows. */
async function device(run: (env: any) => Promise<void>) {
  const originals = new Map(['navigator', 'document', 'window', 'fetch', 'sessionStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const sw = new EventTarget(), doc = new EventTarget(), win = new EventTarget();
  const activations: any[] = [];
  const worker = Object.assign(new EventTarget(), {state: 'installed', postMessage(data: any, ports: MessagePort[]) {
    if (data.type === 'HTOS_RELEASE') ports[0].postMessage({version: '8.61'});
    if (data.type === 'HTOS_SAFE_ACTIVATE') activations.push(data);
  }});
  const registration = Object.assign(new EventTarget(), {waiting: worker as any, installing: null, update: async () => {}});
  Object.assign(sw, {register: async () => registration});
  Object.assign(doc, {visibilityState: 'visible'});
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {onLine: true, serviceWorker: sw}});
  Object.defineProperty(globalThis, 'document', {configurable: true, value: doc});
  Object.defineProperty(globalThis, 'window', {configurable: true, value: win});
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {getItem: (k: string) => storage.get(k) || null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k)}});
  Object.defineProperty(globalThis, 'fetch', {configurable: true, value: async () => ({ok: true, json: async () => ({version: '8.61'})})});
  const bus = new Set<{fns: Set<(event: MessageEvent) => void>}>();
  const posted: any[] = [];
  const open = () => {
    const self = {fns: new Set<(event: MessageEvent) => void>()};
    bus.add(self);
    return {
      postMessage(data: unknown) { posted.push(data); for (const other of bus) if (other !== self) for (const fn of other.fns) queueMicrotask(() => fn({data} as MessageEvent)); },
      addEventListener: (_: 'message', fn: (event: MessageEvent) => void) => self.fns.add(fn),
      removeEventListener: (_: 'message', fn: (event: MessageEvent) => void) => self.fns.delete(fn),
      close: () => bus.delete(self),
    };
  };
  const windows: any[] = [];
  const make = (name: string) => {
    const w: any = {name, hold: '', pending: 0, frozen: false, forced: false, reloads: 0, state: undefined as UpdateState | undefined};
    w.controller = startSafeUpdates({loadedVersion: '8.60', hold: () => w.hold, pending: () => w.pending, signedIn: () => true, channel: open,
      changed: next => { w.state = next; }, freeze: value => { w.frozen = value; }, forceReload: value => { w.forced = value; }, reload: () => { w.reloads++; }});
    windows.push(w);
    return w;
  };
  try {
    const a = make('browser tab'), b = make('installed app');
    await until(() => !a.state?.checking && !b.state?.checking && !!a.state?.available);
    await run({a, b, sw, activations, posted, takeOver: () => { registration.waiting = null; sw.dispatchEvent(new Event('controllerchange')); }});
  } finally {
    for (const w of windows) w.controller.stop();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test('Update now in one window updates an idle second window without closing anything', async () => {
  await device(async ({a, b, activations, takeOver}) => {
    await a.controller.apply();
    assert.equal(activations.length, 1); assert.equal(activations[0].force, true); assert.equal(activations[0].expected, 2);
    assert.equal(b.frozen, true); assert.equal(b.forced, true); assert.equal(b.state.applying, true);
    takeOver();
    assert.equal(a.reloads, 1); assert.equal(b.reloads, 1);
  });
});

test('a busy second window gets a countdown and updates as soon as its work is saved', async () => {
  await device(async ({a, b, activations, takeOver}) => {
    b.hold = 'Finish and close the open form or dialogue before updating.';
    const pressing = a.controller.apply();
    await until(() => b.state?.countdown != null);
    assert.equal(b.state.forced, true); assert.match(b.state.message, new RegExp(`${FORCE_SECONDS} seconds`)); assert.equal(b.frozen, false);
    await until(() => /Waiting up to/.test(a.state.message));
    assert.equal(activations.length, 0);
    b.hold = '';
    await pressing;
    assert.equal(activations.length, 1); assert.equal(b.frozen, true);
    takeOver(); assert.equal(b.reloads, 1); assert.equal(a.reloads, 1);
  });
});

test('pressing Update now in the counting-down window updates it straight away', async () => {
  await device(async ({a, b, activations}) => {
    b.hold = 'Save your work, then return to Overview to update safely.';
    const pressing = a.controller.apply();
    await until(() => b.state?.countdown != null);
    await b.controller.apply();
    assert.equal(b.frozen, true); assert.equal(b.forced, true);
    await pressing; assert.equal(activations.length, 1);
  });
});

test('after the countdown the busy window is updated anyway, but an action still saving gets extra time', async context => {
  await device(async ({a, b, activations}) => {
    b.hold = 'Finish and close the open form or dialogue before updating.'; b.pending = 1;
    context.mock.timers.enable({apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now()});
    try {
      const pressing = a.controller.apply();
      await flush(); context.mock.timers.tick(1000); await flush();
      assert.ok(b.state.countdown >= FORCE_SECONDS - 1 && b.state.countdown <= FORCE_SECONDS); assert.equal(b.frozen, false);
      for (let i = 0; i < FORCE_SECONDS; i++) { context.mock.timers.tick(1000); await flush(); }
      assert.equal(b.frozen, false); assert.match(b.state.message, /being saved/);
      b.pending = 0; context.mock.timers.tick(1000); await flush();
      assert.equal(b.frozen, true); assert.equal(b.forced, true);
      await pressing; assert.equal(activations.length, 1);
    } finally { context.mock.timers.reset(); }
  });
});

test('an automatic update never interrupts a busy second window', async () => {
  await device(async ({a, b, activations}) => {
    b.hold = 'Finish and close the open form or dialogue before updating.';
    await a.controller.apply(false);
    assert.equal(activations.length, 0);
    assert.equal(a.frozen, false); assert.equal(a.state.applying, false); assert.equal(a.state.message, '');
    assert.equal(b.frozen, false); assert.equal(b.state.countdown, undefined);
  });
});

test('an automatic update with an idle second window updates both', async () => {
  await device(async ({a, b, activations}) => {
    await a.controller.apply(false);
    assert.equal(activations.length, 1); assert.equal(activations[0].force, false); assert.equal(activations[0].expected, 2);
    assert.equal(b.frozen, true);
  });
});

test('if the update fails, the other window is unlocked again with its work untouched', async () => {
  await device(async ({a, b, sw, activations}) => {
    await a.controller.apply(false);
    // The worker refuses (for example a third window opened meanwhile).
    const worker = (await (sw as any).register()).waiting;
    sw.dispatchEvent(Object.assign(new Event('message'), {source: worker, data: {type: 'HTOS_UPDATE_HELD', token: activations[0].token}}));
    await flush();
    assert.equal(a.frozen, false); assert.equal(b.frozen, false); assert.equal(b.forced, false); assert.equal(b.state.applying, false);
  });
});
