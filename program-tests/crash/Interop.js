import fs from "node:fs";

const calls = fs.openSync(process.env.INTEROP_CALLS, "w");
const replies = fs.openSync(process.env.INTEROP_REPLIES, "r");
const byte = Buffer.alloc(1);

// The line of the world function that is running, set by `at`.
let line = 0;

const readReply = () => {
  const bytes = [];
  while (fs.readSync(replies, byte, 0, 1, null) === 1 && byte[0] !== 10) {
    bytes.push(byte[0]);
  }
  return Buffer.from(bytes).toString();
};

// A program built without the rewrite has no line from `at`, so this reads the stack.
// PureScript's source maps name the line a function or a `do` block starts on, which is the nearest they get.
const stackLine = () => {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 100;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  for (const frame of stack.split("\n")) {
    const match = frame.match(/[\\/]Main\.purs:(\d+):\d+\)?$/);
    if (match) return Number(match[1]);
  }
  return 0;
};

const send = (name, callLine, args) => {
  fs.writeSync(calls, [name, callLine, ...args].join("\t") + "\n");

  const reply = readReply();
  const tab = reply.indexOf("\t");
  const status = tab === -1 ? reply : reply.slice(0, tab);
  if (status === "done") process.exit(0);
  if (status !== "ok") process.exit(1);
  return tab === -1 ? "" : reply.slice(tab + 1);
};

export const exec = (name) => (args) => () => {
  const callLine = line || stackLine();
  line = 0;
  return send(name, callLine, args);
};

// An Effect is a JavaScript function with no parameters, and a world function
// that takes arguments is a function of one parameter that returns the next.
export const at = (callLine) => (f) =>
  f.length === 0
    ? () => {
        line = callLine;
        return f();
      }
    : (arg) => at(callLine)(f(arg));

send("program_started", 0, []);
