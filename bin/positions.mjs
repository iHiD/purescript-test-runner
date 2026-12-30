// Moves the positions in a build's corefn.json to match a copy of Main.purs
// that a rewrite has changed since, so the next rewrite can read them without
// building the copy again. bin/build-program.sh runs it after each rewrite:
//
//   node positions.mjs <Main.purs as built> <its corefn.json> <the changed copy> <corefn.json to write>
//
// The rewrites before the tracer only put a name in brackets with a call in
// front of it, so `move` in column 3 of line 7 becomes `(InteropAt.at 7 move)`,
// and no line moves. The name itself gets the position the compiler gives the
// call, `InteropAt.at 7 move`, inside the brackets. Anything else that starts
// or ends with the name, such as the statement `move`, now starts or ends with
// the brackets, as the compiler would have it.
//
// If the copy has a change of any other kind, this exits with 1 and writes nothing.
import fs from "node:fs";

const [builtFile, corefnFile, copyFile, outFile] = process.argv.slice(2);
const built = fs.readFileSync(builtFile, "utf8").split("\n").map((text) => Array.from(text));
const copy = fs.readFileSync(copyFile, "utf8").split("\n").map((text) => Array.from(text));
if (built.length !== copy.length) process.exit(1);

const name = /^(?:\p{Lu}[\p{L}\p{N}_']*\.)*[\p{Ll}_][\p{L}\p{N}_']*/u;
const call = /^\((?:\p{Lu}[\p{L}\p{N}_']*\.)*[\p{Ll}_][\p{L}\p{N}_']*(?: \d+)* /u;

// For each line: where each column went, and the names put in brackets, by the column they start at.
const lines = built.map((a, l) => {
  const b = copy[l];
  const to = [];
  const wrapped = new Map();
  // A rewrite puts the import it needs in place of an empty line.
  if (a.join("").trim() === "" && /^import [\p{Lu}][\p{L}\p{N}_'.]* as [\p{Lu}][\p{L}\p{N}_'.]*$/u.test(b.join(""))) return { to, wrapped };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && a[i] === b[j]) {
      to[i++] = j++;
      continue;
    }
    const word = a.slice(i).join("").match(name)?.[0];
    const before = b.slice(j).join("").match(call)?.[0];
    if (!word || !before) process.exit(1);
    const length = Array.from(word).length;
    const inner = j + Array.from(before).length;
    if (b.slice(inner, inner + length + 1).join("") !== `${word})`) process.exit(1);
    wrapped.set(i, { end: i + length, open: j, inner });
    for (let k = 0; k < length; k++) to[i + k] = inner + k;
    i += length;
    j = inner + length + 1;
  }
  to[a.length] = b.length;
  return { to, wrapped };
});

// Columns count characters from 1, as the compiler's do.
const move = (span, node) => {
  const [sl, sc] = span.start;
  const [el, ec] = span.end;
  if (sl === 0) return;
  const at = (l) => lines[l - 1] ?? process.exit(1);
  const s = at(sl);
  const e = at(el);
  const own = sl === el && s.wrapped.get(sc - 1);
  const isName = own && own.end === ec - 1 && node.type === "Var";
  const opens = s.wrapped.get(sc - 1);
  span.start = [sl, 1 + (isName ? own.open + 1 : opens ? opens.open : s.to[sc - 1])];
  // An end just before a name in brackets stays before the brackets.
  const before = e.wrapped.get(ec - 1);
  span.end = [el, 1 + (isName ? own.inner + (own.end - (sc - 1)) : before ? before.open : e.to[ec - 1])];
  if (Number.isNaN(span.start[1] + span.end[1])) process.exit(1);
};

const walk = (node) => {
  if (Array.isArray(node)) return node.forEach(walk);
  if (node === null || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "annotation" && Array.isArray(value?.sourceSpan?.start)) move(value.sourceSpan, node);
    else if (key === "sourceSpan" && Array.isArray(value?.start)) move(value, {});
    else walk(value);
  }
};

const corefn = JSON.parse(fs.readFileSync(corefnFile, "utf8"));
walk(corefn);
fs.writeFileSync(outFile, JSON.stringify(corefn));
