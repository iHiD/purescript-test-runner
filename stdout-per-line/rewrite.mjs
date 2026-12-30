// Gives each print in a copy of Main.purs the line it is on. bin/build-program.sh
// runs it between two builds, as it runs a world's preprocess.mjs:
//
//   node rewrite.mjs <folder with a copy of the code> <the compiler's output folder>
//
// The first build's corefn.json gives the position of every name with the module
// it comes from. This file puts `(WorldsStdout.printAt <line> ...)` around each
// print from Effect.Console or Effect.Class.Console, so `log "hi"` on line 7
// becomes `(WorldsStdout.printAt 7 log) "hi"`, and no line moves.
import fs from "node:fs";
import path from "node:path";

const [sourceDir, outputDir] = process.argv.slice(2);
const mainFile = path.join(sourceDir, "Main.purs");

// These write to standard output. `warn` and `error` write to the error output and are left alone.
const prints = new Set(["log", "logShow", "info", "infoShow", "debug", "debugShow"]);
const consoles = new Set(["Effect.Console", "Effect.Class.Console"]);
const isPrint = (v) => consoles.has(v.moduleName?.join(".")) && prints.has(v.identifier);

const corefn = JSON.parse(fs.readFileSync(path.join(outputDir, "Main", "corefn.json"), "utf8"));
const span = (node) => node?.annotation?.sourceSpan;

// The compiler gives a print that takes a class dictionary, such as `logShow`, a
// top-level name of its own with no position, and each use names that.
const generated = new Set();
for (const decl of corefn.decls) {
  for (const bind of decl.bindType === "Rec" ? decl.binds : [decl]) {
    let head = bind.expression;
    while (head?.type === "App") head = head.abstraction;
    if (span(bind)?.start[0] === 0 && head?.type === "Var" && isPrint(head.value)) generated.add(bind.identifier);
  }
}

// Each place a print is named: the name's own position, or, for a use of a
// generated name, the position of the call that it starts.
const places = new Map();
const add = (s, name) => {
  if (s && s.start[0] > 0 && s.start[0] === s.end[0]) places.set(s.start.join(":"), { line: s.start[0], col: s.start[1], name });
};
const collect = (node, callSpan) => {
  if (Array.isArray(node)) return node.forEach((n) => collect(n, null));
  if (node === null || typeof node !== "object") return;
  if (node.type === "Var") {
    const v = node.value;
    if (isPrint(v) && span(node).start[0] > 0) add({ start: span(node).start, end: span(node).end }, v.identifier);
    else if (v.moduleName?.join(".") === "Main" && generated.has(v.identifier) && callSpan) add({ start: callSpan.start, end: callSpan.start }, null);
    return;
  }
  if (node.type === "App") {
    collect(node.abstraction, callSpan ?? span(node));
    return collect(node.argument, null);
  }
  for (const [key, value] of Object.entries(node)) if (key !== "annotation") collect(value, null);
};
for (const decl of corefn.decls) {
  for (const bind of decl.bindType === "Rec" ? decl.binds : [decl]) collect(bind.expression, null);
}
if (places.size === 0) process.exit(0);

const lines = fs.readFileSync(mainFile, "utf8").split("\n").map((text) => Array.from(text));

// Right to left, so a change leaves the columns before it as they were.
const ordered = [...places.values()].sort((a, b) => b.line - a.line || b.col - a.col);
let changed = 0;
for (const { line, col, name } of ordered) {
  const chars = lines[line - 1] ?? [];
  // The name as written, such as `log` or `Console.log`.
  const text = chars.slice(col - 1).join("").match(/^(?:[A-Z][\w']*\.)*[a-z][\w']*/)?.[0];
  if (!text || !prints.has(text.replace(/^.*\./, "")) || (name && text.replace(/^.*\./, "") !== name)) continue;
  chars.splice(col - 1, Array.from(text).length, `(WorldsStdout.printAt ${line} ${text})`);
  changed++;
}
if (changed === 0) process.exit(0);

// The import takes the place of an empty line next to the imports, so no line moves.
const out = lines.map((chars) => chars.join(""));
const firstImport = out.findIndex((text) => /^import\s/.test(text));
let empty = -1;
for (let i = firstImport - 1; i >= 0 && !/^module\s/.test(out[i]); i--) if (out[i].trim() === "") empty = i;
if (empty === -1) for (let i = firstImport + 1; i < out.length && /^(import\s|\s|--|$)/.test(out[i]); i++) if (out[i].trim() === "") { empty = i; break; }
if (firstImport === -1 || empty === -1) process.exit(1);
out[empty] = "import WorldsStdout as WorldsStdout";

fs.writeFileSync(mainFile, out.join("\n"));
