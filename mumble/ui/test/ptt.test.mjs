// Unit tests for the push-to-talk binding and the browser slot: `pnpm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_BINDING,
  bindingLabel,
  isButton,
  isKey,
  loadBinding,
  loadSlot,
  parseBinding,
  saveBinding,
} from "../src/voice/ptt.ts";

function memory() {
  const data = new Map();
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, v),
  };
}

const broken = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
};

describe("binding", () => {
  it("defaults to Space and survives a round trip", () => {
    const store = memory();
    assert.deepEqual(loadBinding(store), DEFAULT_BINDING);
    saveBinding(store, { kind: "key", code: "F12" });
    assert.deepEqual(loadBinding(store), { kind: "key", code: "F12" });
    saveBinding(store, { kind: "mouse", button: 3 });
    assert.deepEqual(loadBinding(store), { kind: "mouse", button: 3 });
  });
  it("falls back on anything it cannot use", () => {
    for (const raw of [
      null,
      "",
      "{",
      "5",
      "null",
      '{"kind":"key"}',
      '{"kind":"key","code":""}',
      '{"kind":"key","code":"Escape"}',
      '{"kind":"mouse","button":0}',
      '{"kind":"mouse","button":"3"}',
      '{"kind":"pedal"}',
    ]) {
      assert.deepEqual(parseBinding(raw), DEFAULT_BINDING, String(raw));
    }
  });
  it("works without storage", () => {
    assert.deepEqual(loadBinding(broken), DEFAULT_BINDING);
    assert.deepEqual(loadBinding(null), DEFAULT_BINDING);
    saveBinding(broken, { kind: "key", code: "KeyT" });
  });
  it("labels keys and buttons", () => {
    assert.equal(bindingLabel({ kind: "key", code: "KeyT" }), "T");
    assert.equal(bindingLabel({ kind: "key", code: "Digit5" }), "5");
    assert.equal(bindingLabel({ kind: "key", code: "F12" }), "F12");
    assert.equal(bindingLabel({ kind: "mouse", button: 3 }), "Mouse 4");
  });
  it("matches only its own key or button", () => {
    const key = { kind: "key", code: "Space" };
    const mouse = { kind: "mouse", button: 4 };
    assert.ok(
      isKey(key, "Space") && !isKey(key, "Enter") && !isKey(mouse, "Space"),
    );
    assert.ok(isButton(mouse, 4) && !isButton(mouse, 3) && !isButton(key, 4));
  });
});

describe("slot", () => {
  it("picks one of web-1 to web-9 once and keeps it", () => {
    const store = memory();
    assert.equal(
      loadSlot(store, () => 0.999),
      9,
    );
    assert.equal(
      loadSlot(store, () => 0),
      9,
    );
    store.setItem("mumble.webSlot", "12");
    assert.equal(
      loadSlot(store, () => 0),
      1,
    );
    assert.equal(
      loadSlot(broken, () => 0.5),
      5,
    );
  });
});
