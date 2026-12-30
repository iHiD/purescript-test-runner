// The world's preprocess.mjs, but it also adds a comment to the end of each
// line it changes. bin/positions.mjs can't follow that change, so the build
// has to build the copy to get its positions.
// PureScript gives a function no way to learn the line it was named on.
// The test runner's build script runs this file between two builds:
//
//   node preprocess.mjs <folder with a copy of the code> <the compiler's output folder>
//
// The first build's corefn.json has the position of every name in Main.purs.
// This file puts `(InteropAt.at <line> ...)` around each of a world's functions there,
// and the second build compiles the result.
import fs from "node:fs";
import path from "node:path";

const [sourceDir, outputDir] = process.argv.slice(2);
const mainFile = path.join(sourceDir, "Main.purs");

const worlds = new Set(
  fs
    .readdirSync(sourceDir)
    .filter((file) => file.endsWith(".purs"))
    .map((file) => file.slice(0, -".purs".length))
    .filter((module) => module !== "Main" && module !== "Interop"),
);

const spans = new Map();
const collect = (node) => {
  if (Array.isArray(node)) return node.forEach(collect);
  if (node === null || typeof node !== "object") return;
  const span = node.annotation?.sourceSpan;
  if (node.type === "Var" && worlds.has(node.value?.moduleName?.join(".")) && span && span.start[0] === span.end[0]) {
    spans.set(span.start.join(":"), { ...span, name: node.value.identifier });
  }
  Object.values(node).forEach(collect);
};
collect(JSON.parse(fs.readFileSync(path.join(outputDir, "Main", "corefn.json"), "utf8")));
if (spans.size === 0) process.exit(0);

const lines = fs.readFileSync(mainFile, "utf8").split("\n");

// The import takes the place of an empty line next to the imports, so no line of the code moves.
const firstImport = lines.findIndex((text) => /^import\s/.test(text));
const isImportBlock = (text) => /^(import\s|\s|--|$)/.test(text);
let empty = -1;
for (let i = firstImport - 1; i >= 0 && empty === -1 && !/^module\s/.test(lines[i]); i--) {
  if (lines[i].trim() === "") empty = i;
}
for (let i = firstImport + 1; i < lines.length && isImportBlock(lines[i]) && empty === -1; i++) {
  if (lines[i].trim() === "") empty = i;
}
if (firstImport === -1 || empty === -1) process.exit(0);

// Right to left, so a change leaves the columns before it as they were.
const ordered = [...spans.values()].sort((a, b) => b.start[0] - a.start[0] || b.start[1] - a.start[1]);
for (const { start, end, name } of ordered) {
  const chars = Array.from(lines[start[0] - 1] ?? "");
  const text = chars.slice(start[1] - 1, end[1] - 1).join("");
  if (text !== name && !text.endsWith(`.${name}`)) continue;
  chars.splice(start[1] - 1, end[1] - start[1], `(InteropAt.at ${start[0]} ${text})`);
  lines[start[0] - 1] = chars.join("") + (lines[start[0] - 1].endsWith(" -- at") ? "" : " -- at");
}
lines[empty] = "import Interop as InteropAt";

fs.writeFileSync(mainFile, lines.join("\n"));
