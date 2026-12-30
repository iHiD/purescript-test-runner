// Node loads this before the program, with `--import`. It sends each print from
// `console.log`, `console.info` and `console.debug` to the caller as
// @stdout_written, with the line that WorldsStdout.printAt left, in place of
// standard output. bin/run-program.sh holds the calls pipe open on fd 9, and
// each event is written straight away, so prints stay in order with the world calls.
import fs from "node:fs";
import { format } from "node:util";

const calls = (() => {
  if (!process.env.INTEROP_CALLS) return null;
  try {
    fs.fstatSync(9);
    return 9;
  } catch {
    return null;
  }
})();

const escape = (text) => String(text).replace(/[\\\t\n\r]/g, (c) => ({ "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" })[c]);

if (calls !== null) {
  const print = (...args) => {
    const line = globalThis.worldsPrintLine ?? "";
    fs.writeSync(calls, `@stdout_written\t${line}\t${escape(format(...args) + "\n")}\n`);
  };
  console.log = print;
  console.info = print;
  console.debug = print;
}
