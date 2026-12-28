// Reads the JSON that `purs compile --json-errors` writes, on standard input,
// and sends each error to the caller as an @error_raised event.
// Usage: node compile-errors.mjs <calls pipe> < errors.json
import fs from "node:fs";

const [callsPipe] = process.argv.slice(2);
const input = fs.readFileSync(0, "utf8");

const escape = (text) => String(text).replace(/[\\\t\n\r]/g, (c) => ({ "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" })[c]);

// The compiler's message is indented by two spaces, with a blank line at the end.
const tidy = (message) =>
  message
    .replace(/\s+$/, "")
    .split("\n")
    .map((line) => line.replace(/^ {2}/, ""))
    .join("\n")
    .trim()
    .replace(/\n{3,}/g, "\n\n");

let errors;
try {
  errors = JSON.parse(input).errors ?? [];
} catch {
  // Anything that isn't the compiler's JSON, such as a crash of the compiler, goes out as it came.
  errors = [{ errorCode: "", message: input }];
}

// The parser stops at the first syntax error, and only that one is sent.
const syntax = errors.find((e) => e.errorCode === "ErrorParsingModule");
const events = (syntax ? [syntax] : errors).map((error) => {
  const file = (error.filename ?? "").replace(/^.*\//, "");
  const at = error.position;
  const raw =
    `Error${at ? ` at ${file}:${at.startLine}:${at.startColumn}` : ""}\n` +
    error.message.replace(/\s+$/, "") +
    (error.errorLink ? `\n\n  See ${error.errorLink} for more information.` : "");
  const pairs = at ? ["file", file, "start_column", at.startColumn, "end_line", at.endLine, "end_column", at.endColumn] : file ? ["file", file] : [];
  const kind = error === syntax ? "syntax" : "compile";
  return ["@error_raised", kind, at?.startLine ?? "", error.errorCode, tidy(error.message), ...pairs, "raw", raw];
});

fs.appendFileSync(callsPipe, events.map((fields) => fields.map(escape).join("\t") + "\n").join(""));
