// Adds tracer calls to a copy of Main.purs, so that the program reports each
// line it runs and each name it binds. bin/build-program.sh runs it between two builds:
//
//   node rewrite.mjs <folder with a copy of the code> <the compiler's output folder> [<line>,<line>...]
//
// The first build's corefn.json gives the position of every statement, binding
// and function body. The calls go into existing lines, so no line moves:
//
//   main = do                       main = do
//     move                            WorldsTrace.lineAt 11 $ move
//     ahead <- canMove                ahead <- WorldsTrace.lineAt 12 $ WorldsTrace.boundM 12 "ahead" $ canMove
//     let n = steps 2                 let n = WorldsTrace.lineAt 13 $ WorldsTrace.bound 13 "n" $ steps 2
//   steps n = n * 2                 steps n = let _ = WorldsTrace.params 14 { n } in n * 2
//
// `let _ = ... in` keeps a function's last call in tail position, so a function
// that calls itself still compiles to a loop. The optional third argument lists
// lines to leave alone, which the build uses when the traced copy fails to compile.
import fs from "node:fs";
import path from "node:path";

const [sourceDir, outputDir, skipArg = ""] = process.argv.slice(2);
const mainFile = path.join(sourceDir, "Main.purs");
const skipLines = new Set(skipArg.split(",").filter(Boolean).map(Number));

const corefn = JSON.parse(fs.readFileSync(path.join(outputDir, "Main", "corefn.json"), "utf8"));
const source = fs.readFileSync(mainFile, "utf8");
// Columns count characters, as the compiler's do.
const lines = source.split("\n").map((text) => Array.from(text));

// Marks each character as code, or as part of a literal or a comment, so that
// keywords and tokens are only found in code.
const CODE = 0;
const LITERAL = 1;
const COMMENT = 2;
const mask = lines.map((chars) => chars.map(() => CODE));
{
  let depth = 0; // nested {- -} comments
  let string = null; // '"' or '"""'
  const isIdent = (c) => c !== undefined && /[\p{L}\p{N}_']/u.test(c);
  for (let l = 0; l < lines.length; l++) {
    const chars = lines[l];
    for (let i = 0; i < chars.length; i++) {
      const rest = (n) => chars.slice(i, i + n).join("");
      if (depth > 0) {
        mask[l][i] = COMMENT;
        if (rest(2) === "{-") (depth++, (mask[l][i + 1] = COMMENT), i++);
        else if (rest(2) === "-}") (depth--, (mask[l][i + 1] = COMMENT), i++);
      } else if (string === '"""') {
        mask[l][i] = LITERAL;
        if (rest(3) === '"""') ((mask[l][i + 1] = mask[l][i + 2] = LITERAL), (i += 2), (string = null));
      } else if (string === '"') {
        mask[l][i] = LITERAL;
        if (chars[i] === "\\") ((mask[l][i + 1] = LITERAL), i++);
        else if (chars[i] === '"') string = null;
      } else if (rest(2) === "{-") {
        depth = 1;
        mask[l][i] = mask[l][i + 1] = COMMENT;
        i++;
      } else if (rest(2) === "--" && !/[:!#$%&*+./<=>?@\\^|~-]/.test(chars[i + 2] ?? " ") && !/[:!#$%&*+./<=>?@\\^|~]/.test(chars[i - 1] ?? " ")) {
        for (let j = i; j < chars.length; j++) mask[l][j] = COMMENT;
        break;
      } else if (rest(3) === '"""') {
        string = '"""';
        mask[l][i] = mask[l][i + 1] = mask[l][i + 2] = LITERAL;
        i += 2;
      } else if (chars[i] === '"') {
        string = '"';
        mask[l][i] = LITERAL;
      } else if (chars[i] === "'" && !isIdent(chars[i - 1])) {
        // A character literal, such as 'a' or '\n'.
        const end = chars[i + 1] === "\\" ? chars.indexOf("'", i + 2) : i + 2;
        if (chars[end] === "'") {
          for (let j = i; j <= end; j++) mask[l][j] = LITERAL;
          i = end;
        }
      }
    }
    // A string with a gap ends a line with a backslash, and goes on after the next one.
    if (string === '"' && chars.at(-1) !== "\\") string = null;
  }
}

const isCode = (l, c) => mask[l - 1]?.[c - 1] === CODE;
const charAt = (l, c) => lines[l - 1]?.[c - 1];
const identChar = /[\p{L}\p{N}_']/u;
const symbolChar = /[:!#$%&*+./<=>?@\\^|~-]/;

// The code token that ends before line l, column c, skipping spaces and comments.
const tokenBefore = (l, c) => {
  let line = l;
  let col = c - 1;
  const skipped = (col) => mask[line - 1][col - 1] === COMMENT || (isCode(line, col) && /\s/.test(charAt(line, col)));
  for (;;) {
    while (col >= 1 && skipped(col)) col--;
    if (col >= 1) break;
    line--;
    if (line < 1) return null;
    col = lines[line - 1].length;
  }
  if (!isCode(line, col)) return { text: '"', line, col };
  const kind = identChar.test(charAt(line, col)) ? identChar : symbolChar.test(charAt(line, col)) ? symbolChar : null;
  let start = col;
  if (kind) while (start > 1 && isCode(line, start - 1) && kind.test(charAt(line, start - 1))) start--;
  return { text: lines[line - 1].slice(start - 1, col).join(""), line, col: start };
};

const codeText = (l, from, to) =>
  lines[l - 1]
    .slice(from - 1, to - 1)
    .map((ch, i) => (isCode(l, from + i) ? ch : " "))
    .join("");

// The column of a line's first code, or null for a line with none.
const indentOf = (l) => {
  const chars = lines[l - 1];
  for (let c = 1; c <= chars.length; c++) if (isCode(l, c) && !/\s/.test(chars[c - 1])) return c;
  return null;
};

// The words on the left of an `=` or `->`, where a function's parameters and
// a pattern's names are written. Guards on the lines below a function's name
// are followed back to it.
const wordsBefore = (token) => {
  let text = codeText(token.line, 1, token.col);
  for (let l = token.line - 1; l >= 1 && /^\s*\|/.test(text); l--) text = codeText(l, 1, lines[l - 1].length + 1) + " " + text;
  return new Set(text.match(/[\p{Ll}_][\p{L}\p{N}_']*/gu) ?? []);
};

const span = (node) => node?.annotation?.sourceSpan;
const start = (node) => {
  const s = span(node);
  return s && s.start[0] > 0 ? { line: s.start[0], col: s.start[1] } : null;
};

// The compiler gives each use of a class member, such as `bind` in a do block,
// a top-level name of its own with no position. This maps those names to what they apply.
const generated = new Map();
const headOf = (node) => {
  while (node?.type === "App") node = node.abstraction;
  return node;
};
const argsOf = (node) => {
  const args = [];
  while (node?.type === "App") (args.unshift(node.argument), (node = node.abstraction));
  return args;
};
const qualified = (v) => [...(v.moduleName ?? []), v.identifier].join(".");
for (const decl of corefn.decls) {
  for (const bind of decl.bindType === "Rec" ? decl.binds : [decl]) {
    const s = span(bind);
    if (s && s.start[0] === 0) {
      const head = headOf(bind.expression);
      if (head?.type === "Var") generated.set(bind.identifier, { name: qualified(head.value), args: argsOf(bind.expression) });
    }
  }
}
const resolve = (node) => {
  if (node?.type !== "Var") return null;
  const local = node.value.moduleName?.join(".") === "Main" && generated.get(node.value.identifier);
  return local ? local : { name: qualified(node.value), args: [] };
};

// Where each statement of a do block is: the compiler turns `x <- e` into
// `bind e (\x -> rest)` and `e` into `discard e (\_ -> rest)`.
const statement = (node) => {
  if (node.type !== "App" || node.argument?.type !== "Abs" || node.abstraction?.type !== "App") return null;
  const fn = node.abstraction.abstraction;
  // A class member used once is applied to its dictionary in place.
  const head = fn?.type === "App" && headOf(fn)?.type === "Var" ? { name: qualified(headOf(fn).value), args: argsOf(fn) } : resolve(fn);
  if (head?.name !== "Control.Bind.bind" && head?.name !== "Control.Bind.discard") return null;
  const dictionary = head.args.at(-1);
  return {
    kind: head.name.endsWith("bind") ? "bind" : "discard",
    effect: dictionary?.type === "Var" && qualified(dictionary.value) === "Effect.bindEffect",
    expression: node.abstraction.argument,
    rest: node.argument,
  };
};

const insertions = [];
let order = 0;
const insert = (at, text) => {
  insertions.push({ ...at, text, order: order++ });
};
// Each place gets one `lineAt`, because the nodes of an expression can start at the same place.
const lineAtPlaces = new Set();
const lineAt = (at, text) => {
  const key = `${at.line}:${at.col}`;
  if (!text || lineAtPlaces.has(key)) return;
  lineAtPlaces.add(key);
  insert(at, text);
};

// The compiler can rename a name that a pattern binds, so the name is read from the code.
const sourceName = (node, name) => {
  const at = start(node);
  const text = at ? lines[at.line - 1].slice(at.col - 1).join("").match(/^[\p{Ll}_][\p{L}\p{N}_']*/u)?.[0] : null;
  return text ?? name;
};
const binderNames = (binders, names = []) => {
  for (const b of binders ?? []) {
    if (b.binderType === "VarBinder") names.push(sourceName(b, b.identifier));
    if (b.binderType === "NamedBinder") (names.push(sourceName(b, b.identifier)), binderNames([b.binder], names));
    if (b.binderType === "ConstructorBinder") binderNames(b.binders, names);
    if (b.binderType === "LiteralBinder") {
      const value = b.literal?.value;
      if (Array.isArray(value)) binderNames(value.map((x) => (Array.isArray(x) ? x[1] : x)), names);
    }
  }
  return names;
};

// `context.line` is the line already reported for the code around a node, so a
// body on the same line doesn't report it again. In `context.loading`, code runs
// as the module loads, before the program starts, and isn't traced.
const doBlocks = new WeakSet();
const visit = (node, context) => {
  if (!node || typeof node !== "object") return;
  // The only statement of a do block has no `bind` or `discard` around it.
  const at = start(node);
  if (at && !statement(node) && !doBlocks.has(node)) {
    // The statement can start with brackets, as in `(InteropAt.at 7 move)`.
    let from = at;
    let token = tokenBefore(at.line, at.col);
    while (token?.text === "(") (from = token), (token = tokenBefore(token.line, token.col));
    if (token?.text === "do") {
      doBlocks.add(node);
      return blockRest(node, from.col, context, true);
    }
  }
  switch (node.type) {
    case "Abs":
      return func(node, context, true);
    case "App": {
      const stmt = statement(node);
      if (stmt) return doStatement(node, stmt, context);
      visit(node.abstraction, context);
      return visit(node.argument, context);
    }
    case "Let":
      for (const bind of node.binds.flatMap((b) => (b.bindType === "Rec" ? b.binds : [b]))) binding(bind, context);
      return body(node.expression, [], context);
    case "Case":
      node.caseExpressions.forEach((e) => visit(e, context));
      return alternatives(node, [], context);
    case "Literal": {
      const value = node.value?.value;
      if (Array.isArray(value)) value.forEach((x) => visit(Array.isArray(x) ? x[1] : x, context));
      return;
    }
    case "Accessor":
      return visit(node.expression, context);
    case "ObjectUpdate":
      visit(node.expression, context);
      return (node.updates ?? []).forEach(([, e]) => visit(e, context));
  }
};

const alternatives = (node, names, context) => {
  for (const alt of node.caseAlternatives) {
    const bound = [...names, ...binderNames(alt.binders)];
    if (alt.isGuarded) {
      for (const g of alt.expressions) {
        visit(g.guard, context);
        body(g.expression, bound, context);
      }
    } else body(alt.expression, bound, context);
  }
};

// A body follows `=`, `->`, `then`, `else` or `in`. It reports its line, and the
// names that `names` binds, if the code on the left of it names them.
const body = (node, names, context) => {
  const at = start(node);
  let token = at && tokenBefore(at.line, at.col);
  if (!token || context.loading) return visit(node, context);
  // A do block reports its statements' lines itself, so only the names go before its `do`.
  let place = at;
  if (token.text === "do") {
    place = { line: token.line, col: token.col };
    token = tokenBefore(token.line, token.col);
    if (!token) return visit(node, context);
  }
  if (!["=", "->", "then", "else", "in"].includes(token.text)) return visit(node, context);
  const words = token.text === "=" || token.text === "->" ? wordsBefore(token) : new Set();
  const shown = [...new Set(names)].filter((name) => words.has(name) && /^[\p{Ll}_][\p{L}\p{N}_']*$/u.test(name) && name !== "_");
  let text = "";
  if (place === at && at.line !== context.line) text += `let _ = WorldsTrace.line ${at.line} in `;
  // Before a do block, the names are reported when its action runs.
  if (shown.length) text += place === at ? `let _ = WorldsTrace.params ${place.line} { ${shown.join(", ")} } in ` : `WorldsTrace.paramsM ${place.line} { ${shown.join(", ")} } \\_ -> `;
  if (text) insert(place, text);
  visit(node, { ...context, line: place === at && text ? at.line : context.line });
};

// A function, a lambda, or a `let` or `where` function. `lambda` keeps the
// line of the code around it, because a lambda often sits on that line.
const func = (node, context, lambda) => {
  const args = [];
  let inner = node;
  while (inner.type === "Abs") (args.push(inner.argument), (inner = inner.body));
  const inside = { line: lambda ? context.line : null, loading: false };
  // Patterns in the parameters become a `case` on the parameters, with no `=` before it.
  const scrutinees = inner.type === "Case" && inner.caseExpressions.every((e) => e.type === "Var" && !e.value.moduleName && args.includes(e.value.identifier));
  const at = start(inner);
  const token = at && tokenBefore(at.line, at.col);
  if (scrutinees && !(token && ["=", "->"].includes(token.text))) return alternatives(inner, args, inside);
  body(inner, args, inside);
};

const binding = (bind, context) => {
  const value = bind.expression;
  if (value.type === "Abs") return func(value, context, false);
  const at = start(value);
  const token = at && tokenBefore(at.line, at.col);
  const name = bind.identifier;
  // The compiler adds bindings of its own, such as `show1` for a class member, which aren't in the code.
  const named = sourceName(bind, null) === name;
  if (!token || token.text !== "=" || context.loading || !named) return visit(value, context);
  const line = span(bind).start[0] || at.line;
  insert(at, `${line !== context.line ? `WorldsTrace.lineAt ${line} $ ` : ""}WorldsTrace.bound ${line} "${name}" $ `);
  visit(value, { ...context, line });
};

const doStatement = (node, stmt, context) => {
  const at = start(node);
  const expr = start(stmt.expression);
  // Code that runs as the module loads isn't traced. A do block in Effect runs when its action runs.
  const loading = context.loading && !stmt.effect;
  const traced = Boolean(at && expr && !loading && expr.line === at.line);
  if (traced) {
    const lineCall = at.line !== context.line ? `WorldsTrace.lineAt ${at.line} $ ` : "";
    const left = codeText(at.line, at.col, expr.col);
    const bind = left.match(/^\s*([\p{Ll}_][\p{L}\p{N}_']*)\s*<-[\s(]*$/u);
    const name = stmt.rest.argument;
    if (stmt.kind === "discard" && /^[\s(]*$/.test(left)) lineAt(at, lineCall);
    else if (stmt.kind === "bind" && bind && bind[1] === name) insert(expr, `${lineCall}WorldsTrace.boundM ${at.line} "${name}" $ `);
    else if (stmt.kind === "bind" && /<-[\s(]*$/.test(left)) lineAt(expr, lineCall);
  }
  const inside = { line: traced ? at.line : context.line, loading };
  visit(stmt.expression, inside);
  blockRest(stmt.rest.body, at ? at.col : null, inside);
};

// What follows a statement in a do block, whose statements start at column `col`:
// another statement, a `let`, or the block's last statement, which is its value
// and has no `bind` or `discard` of its own.
// A block's only statement can be in any monad, so its line is reported when its action runs.
const blockRest = (node, col, context, only = false) => {
  if (!node || statement(node)) return visit(node, context);
  const at = start(node);
  const first = at && col !== null && indentOf(at.line) === col && /^[\s(]*$/.test(codeText(at.line, col, at.col));
  const onLine = at && at.line === context.line;
  if (node.type === "Let" && at && lines[at.line - 1].slice(at.col - 1, at.col + 2).join("") === "let" && (first || onLine)) {
    for (const bind of node.binds.flatMap((b) => (b.bindType === "Rec" ? b.binds : [b]))) binding(bind, context);
    return blockRest(node.expression, col, context);
  }
  if (first && !onLine && !context.loading) {
    lineAt({ line: at.line, col }, only ? `WorldsTrace.lineM ${at.line} \\_ -> ` : `WorldsTrace.lineAt ${at.line} $ `);
    return visit(node, { ...context, line: at.line });
  }
  visit(node, context);
};

for (const decl of corefn.decls) {
  for (const bind of decl.bindType === "Rec" ? decl.binds : [decl]) {
    if (span(bind)?.start[0] === 0) continue;
    if (bind.expression.type === "Abs") func(bind.expression, { line: null, loading: false }, false);
    else visit(bind.expression, { line: null, loading: true });
  }
}
// A line the compiler named loses its insertions, and so does the nearest line
// above it that has some, because an error can show up on the line after its
// cause, as when `\_ -> do` gets a block that isn't an action.
{
  const has = new Set(insertions.map((i) => i.line));
  const dropped = new Set();
  for (const line of skipLines) {
    dropped.add(line);
    let l = line - 1;
    while (l > 0 && !has.has(l)) l--;
    dropped.add(l);
  }
  insertions.splice(0, insertions.length, ...insertions.filter((i) => !dropped.has(i.line)));
}
if (insertions.length === 0) process.exit(0);

// Layout: a block that opens after an insertion on the same line, as in
// `f x = case x of Just y -> y` with `Nothing -> 0` below it, moves right, so the
// lines of the block below it move right by as much.
const added = new Map(); // line -> [column, length] of each insertion
for (const { line, col, text } of insertions) {
  if (!added.has(line)) added.set(line, []);
  added.get(line).push([col, Array.from(text).length]);
}
const shift = new Map();
for (const [line, list] of added) {
  const chars = lines[line - 1];
  const code = codeText(line, 1, chars.length + 1);
  for (const word of code.matchAll(/(?<![\p{L}\p{N}_'.])(do|ado|of|let|where)(?![\p{L}\p{N}_'])/gu)) {
    // The block's first token, if it is on the same line.
    let col = Array.from(code.slice(0, word.index)).length + word[0].length + 1;
    while (col <= chars.length && (!isCode(line, col) || /\s/.test(chars[col - 1]))) col++;
    if (col > chars.length || !isCode(line, col)) continue;
    const moved = list.filter(([c]) => c < col).reduce((sum, [, n]) => sum + n, 0);
    if (moved === 0) continue;
    for (let l = line + 1; l <= lines.length; l++) {
      const indent = indentOf(l);
      if (indent === null) continue;
      if (indent < col) break;
      shift.set(l, (shift.get(l) ?? 0) + moved);
    }
  }
}

// Right to left, so each insertion leaves the columns before it as they were.
insertions.sort((a, b) => a.line - b.line || b.col - a.col || b.order - a.order);
for (const { line, col, text } of insertions) lines[line - 1].splice(col - 1, 0, text);
for (const [line, n] of shift) lines[line - 1].unshift(" ".repeat(n));

// The tracer's import takes the place of an empty line next to the imports, so no line moves.
const out = lines.map((chars) => chars.join(""));
const firstImport = out.findIndex((text) => /^import\s/.test(text));
let empty = -1;
for (let i = firstImport - 1; i >= 0 && !/^module\s/.test(out[i]); i--) if (out[i].trim() === "") empty = i;
if (empty === -1) for (let i = firstImport + 1; i < out.length && /^(import\s|\s|--|$)/.test(out[i]); i++) if (out[i].trim() === "") { empty = i; break; }
if (firstImport === -1 || empty === -1) process.exit(1);
out[empty] = "import WorldsTrace as WorldsTrace";

fs.writeFileSync(mainFile, out.join("\n"));
