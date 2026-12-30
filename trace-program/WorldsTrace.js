import fs from "node:fs";

// bin/run-program.sh holds the calls pipe open on fd 9. Each event is written
// straight away, so events stay in order with the world calls that Interop.js writes.
const calls = (() => {
  if (!process.env.INTEROP_CALLS) return null;
  try {
    fs.fstatSync(9);
    return 9;
  } catch {
    return null;
  }
})();

const LINE_LIMIT = 10000;
let linesSent = 0;
let on = calls !== null;
let lastLine = null;

const escape = (text) => String(text).replace(/[\\\t\n\r]/g, (c) => ({ "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" })[c]);
const send = (...fields) => fs.writeSync(calls, fields.map(escape).join("\t") + "\n");

// A Ref from Effect.Ref, and an STRef, is an object that holds only `value`.
const isRef = (v) => v !== null && typeof v === "object" && v.constructor === Object && Object.keys(v).length === 1 && "value" in v;

// Shows a value from its JavaScript form, close to what `show` gives, as in
// `(Just 3)`, `[1,2]` or `{ x: 1 }`. Functions and actions give null and aren't sent.
const format = (v, depth = 0) => {
  if (depth > 6) return "…";
  if (v === undefined) return "unit";
  if (v === null) return "null";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") return Object.is(v, -0) ? "0" : String(v);
  if (typeof v === "boolean") return String(v);
  if (typeof v === "function") return depth === 0 ? null : "<function>";
  if (Array.isArray(v)) return "[" + v.map((x) => format(x, depth + 1)).join(",") + "]";
  if (isRef(v)) return depth === 0 ? `Ref ${format(v.value, depth + 1)}` : "<Ref>";
  const name = v.constructor?.name;
  if (name === "Cons" || name === "Nil") {
    const items = [];
    for (let node = v; node?.constructor?.name === "Cons"; node = node.value1) items.push(format(node.value0, depth + 1));
    return "(" + [...items, "Nil"].join(" : ") + ")";
  }
  if (v.constructor && v.constructor !== Object) {
    const args = Object.keys(v).filter((k) => /^value\d+$/.test(k)).map((k) => format(v[k], depth + 1));
    return args.length ? `(${name} ${args.join(" ")})` : name;
  }
  const entries = Object.entries(v);
  return entries.length ? "{ " + entries.map(([k, x]) => `${k}: ${format(x, depth + 1)}`).join(", ") + " }" : "{}";
};

// Refs that have been reported, so a change made through them is reported at the next line.
const watched = [];

const changed = (at, name, value) => {
  if (!on) return;
  if (isRef(value)) watched.push({ name, ref: value, last: value.value });
  const text = format(value);
  if (text !== null) send("@variable_changed", at, name, text);
};

const checkRefs = () => {
  for (const w of watched) {
    if (w.ref.value !== w.last) {
      w.last = w.ref.value;
      send("@variable_changed", lastLine ?? "", w.name, format(w.ref));
    }
  }
};

const started = (n) => {
  if (!on) return;
  checkRefs();
  if (linesSent >= LINE_LIMIT) {
    send("@lines_stopped", n);
    on = false;
    globalThis.worldsTraceLine = undefined;
    return;
  }
  linesSent++;
  lastLine = n;
  // bin/run-program.mjs gives a runtime error this line, which is exact, where the stack names the block's first line.
  globalThis.worldsTraceLine = n;
  send("@line_started", n);
};

process.on("exit", () => {
  if (on) checkRefs();
});

export const line = (n) => {
  started(n);
  return undefined;
};

export const lineAt = (n) => {
  started(n);
  return (x) => x;
};

export const params = (n) => (record) => {
  for (const [name, value] of Object.entries(record)) changed(n, name, value);
  return undefined;
};

export const bound = (n) => (name) => (value) => {
  changed(n, name, value);
  return value;
};
