// Runs the program that bin/build-program.sh built, and sends an error that
// stops it to the caller as @error_raised, with one @error_frame_added for
// each frame of the stack in Main.purs.
// Usage: node --enable-source-maps run-program.mjs <folder that holds the built program>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const programDir = path.resolve(process.argv[2]);
Error.stackTraceLimit = 100;

// bin/run-program.sh holds the calls pipe open on fd 9.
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
const send = (...fields) => {
  if (calls !== null) fs.writeSync(calls, fields.map(escape).join("\t") + "\n");
};

// Curried functions compile to nested anonymous functions, so each frame is
// named by the top-level declaration whose lines hold it.
const declarations = () => {
  try {
    const corefn = JSON.parse(fs.readFileSync(path.join(programDir, "build/output/Main/corefn.json"), "utf8"));
    const found = [];
    for (const decl of corefn.decls) {
      for (const bind of decl.bindType === "Rec" ? decl.binds : [decl]) {
        // The compiler's own declarations, such as `bind` for a do block, have no position.
        if (bind.annotation.sourceSpan.start[0] === 0) continue;
        let first = Infinity;
        let last = 0;
        const walk = (node) => {
          if (Array.isArray(node)) return node.forEach(walk);
          if (node === null || typeof node !== "object") return;
          const span = node.sourceSpan;
          if (span && span.start[0] > 0) (first = Math.min(first, span.start[0])), (last = Math.max(last, span.end[0]));
          Object.values(node).forEach(walk);
        };
        walk(bind);
        if (last > 0) found.push({ name: bind.identifier, first, last });
      }
    }
    return found;
  } catch {
    return [];
  }
};

const frameLines = (error) => {
  const lines = [];
  for (const frame of String(error?.stack ?? "").split("\n")) {
    const match = frame.match(/[\\/]Main\.purs:(\d+):\d+\)?$/);
    if (match) lines.push(Number(match[1]));
  }
  return lines;
};

let reported = false;
const report = (error) => {
  if (reported) return;
  reported = true;
  const lines = frameLines(error);
  const type = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : String(error);
  // With executed lines, the tracer knows the line that was running.
  send("@error_raised", "runtime", globalThis.worldsTraceLine ?? lines[0] ?? "", type, message, "file", "Main.purs");
  if (lines.length === 0) return;
  const decls = declarations();
  let previous = null;
  for (const line of lines) {
    // The tracer's wrappers add frames on the same line, so a frame that repeats the one before it is left out.
    if (line === previous) continue;
    previous = line;
    const holding = decls.filter((d) => d.first <= line && line <= d.last).sort((a, b) => a.last - a.first - (b.last - b.first))[0];
    send("@error_frame_added", line, "Main.purs", holding?.name ?? "");
  }
};

const fail = (error) => {
  report(error);
  console.error(error);
  process.exit(1);
};
process.on("uncaughtException", fail);

try {
  const { main } = await import(pathToFileURL(path.join(programDir, "build/output/Main/index.js")).href);
  main();
} catch (error) {
  fail(error);
}
