// An Effect is a JavaScript function with no parameters, and a print that takes
// an argument is a function of one parameter that returns the next. When the
// print's action runs, it leaves its line for stdout.mjs, which sends the text.
export const printAt = (line) => (f) =>
  typeof f !== "function"
    ? f
    : f.length === 0
      ? () => {
          globalThis.worldsPrintLine = line;
          try {
            return f();
          } finally {
            globalThis.worldsPrintLine = undefined;
          }
        }
      : (arg) => printAt(line)(f(arg));
