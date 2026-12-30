# Exercism PureScript Test Runner

The Docker image for automatically run tests on PureScript solutions submitted
to [exercism][web-exercism].

This repository contains the PureScript test runner, which implements the
[test runner interface](https://exercism.org/docs/building/tooling/test-runners/interface).


## Running the Tests in Docker container

To run a solution's test in the Docker container, do the following:
1. Open terminal in project's root
2. Run `./bin/run-in-docker.sh <exercise> <solution-folder> <output-folder>`

[test-runner-interface]: https://github.com/exercism/automated-tests/blob/master/docs/interface.md
[web-exercism]: https://exercism.io/


## Run a program

A caller that runs one program several times builds it once, so building and running are two scripts.

`./bin/build-program.sh <program-dir>` compiles the PureScript modules in that folder, with `Main.purs` as the entry module, and leaves the JavaScript in the folder's `build/output` folder.
It uses `purs` and the pre-compiled packages directly, without Spago, so a program can use every package that the image holds pre-compiled: the ones in `pre-compiled/spago.yaml` and the packages they depend on.
If the program doesn't compile, the script prints each error with its file, line and column on the error output and exits with the compiler's exit code.
It prints nothing if the program compiles, and leaves the compiler's warnings out, as a test run's results do.

A library that needs the line its functions are named on can put `preprocess.mjs` in the folder.
After the first build, the script runs it with the path of its copy of the code and the path of a folder that holds the first build's `Main/corefn.json`, and the copy is built again with the rewrites below.

Each rewrite keeps every line in place.
After a rewrite that only puts names in brackets with a call in front of them, as `preprocess.mjs` does, `bin/positions.mjs` moves the positions in the first build's `corefn.json` to match the copy, so the next rewrite can read them without another build.
The program is then built only twice: once as it was written, so that its errors are the student's own, and once with every rewrite.
If a rewrite changes the copy in any other way, the script builds the copy to get its positions.

`./bin/run-program.sh <program-dir>` runs the built `main` once with `node --enable-source-maps`.
The caller sets `INTEROP_CALLS` and `INTEROP_REPLIES` to the paths of two named pipes before it starts the script.
The program inherits them, and its library uses them to send each call to the caller and read the reply.
The program's output, error output and exit code are its own.

`bin/build-program.sh` and `bin/run-program.sh` each start by sending one line on the calls pipe, which names the runner's features: `@launched`, then `programs.stdout` and `programs.structured_errors`, separated by tabs.

### Structured errors

`programs.structured_errors` in `@launched` says that the scripts send errors as events on the calls pipe.

- If the code doesn't compile, `bin/compile-errors.mjs` sends one `@error_raised` for each error in the compiler's JSON, with the line, `file`, `start_column`, `end_line`, `end_column` and `raw`.
  The type is the compiler's error code, such as `TypesDoNotUnify`.
  `ErrorParsingModule` gives the kind `syntax`, and only that first error is sent. Any other code gives `compile`.
- `bin/run-program.sh` runs `main` through `bin/run-program.mjs`.
  If the program throws, it sends `@error_raised` with the kind `runtime`, the JavaScript error's name and message, and the line of the first `Main.purs` frame on the source-mapped stack.
  Then it sends one `@error_frame_added` for each `Main.purs` frame, named by the top-level declaration that holds its line.
  The source maps name the line that a function or a `do` block starts on, which can be a line or two above the statement that threw.
  When the program reports its executed lines, the error has the tracer's last line instead, which is the statement that threw.

### Executed lines

After `preprocess.mjs` and the rewrite of prints below, the script adds tracer calls to its copy of `Main.purs` with `trace-program/rewrite.mjs`, and builds it again with `trace-program/WorldsTrace.purs` and `WorldsTrace.js`.
The rewrite finds each statement, binding and function body from the first build's `corefn.json`, and puts the calls into existing lines, so no line moves.
`bin/run-program.sh` then adds `programs.executed_lines` to `@launched`, and the program sends these events on the calls pipe:

- `@line_started` as each statement of a do block, and each function, lambda, `case` branch, `if` branch and guard, starts.
  A body on the same line as the code around it doesn't send its line again.
- `@variable_changed` for each parameter, each name a pattern binds, each `let` and `where` value, and each `x <- action`, with the value shown much as `show` shows it, such as `(Just 3)` or `{ x: 1 }`.
  Functions aren't sent.
  A `Ref` is sent again whenever its value changes, at the next line.
- `@lines_stopped` after 10,000 lines, after which the program runs on with no tracing.

`let _ = WorldsTrace.line 7 in body` keeps a function's last call in tail position, so a function that calls itself still compiles to a loop.
Code that runs as the module loads, such as a top-level value or a `let` at the start of `main`, isn't traced.
If the traced copy doesn't compile, the script leaves alone the lines the compiler names and tries once more.
If that fails too, it builds the program without tracer calls, and `@launched` leaves out `programs.executed_lines`.

### Stdout per line

After `preprocess.mjs`, the script gives each print in its copy of `Main.purs` the line it is on, with `stdout-per-line/rewrite.mjs`, and builds it again with `stdout-per-line/WorldsStdout.purs` and `WorldsStdout.js`.
The rewrite finds each `log`, `logShow`, `info`, `infoShow`, `debug` and `debugShow` from `Effect.Console` or `Effect.Class.Console` in the first build's `corefn.json`, and turns `log "hi"` on line 7 into `(WorldsStdout.printAt 7 log) "hi"`, so no line moves.
The line is the one that names the print, so a print inside a helper function gives the helper's line.

`bin/run-program.sh` then adds `programs.stdout_per_line` to `@launched`, and loads `stdout-per-line/stdout.mjs` before the program.
It sends each print as `@stdout_written` on the calls pipe, in place of standard output, so prints arrive in order with the world calls.
A print with no line, such as one from a library, is sent with an empty line.
If the changed copy doesn't compile, the program is built without it, and its prints go to standard output.

`./bin/run-tests-in-docker.sh` also runs `bin/run-program-tests.sh`, which builds and runs the programs in `program-tests/` with a stand-in for the caller.


## Design Goal and Implementation

Due to the sandboxed environment we need to prepare everything we need in
advance. All the PureScript packages that may be used for a solution are
downloaded and pre-compiled. To make this happen we've setup a basic spago
project under `./pre-compiled`. Note that the package-set set in
`packages.dhall` must correspond with the one used by in the exercises
repository (exercism/purescript). This directory is copied into the Docker
image and from there all dependencies are installed and compiled. All the
necessary bits are then available to be used by `bin/run.sh` to setup a spago
project to build the submitted solution.

The `bin/run.sh` script will piece together a spago project to build and test
the submitted solution. The project is built under `/tmp/build` which is
mounted as a `tmpfs` which is required for write-access. A `tmpfs` is also
speedier than reading from or writing to a `bind` mount. See `docs/spago.md`
for more details on running spago in a sandbox.
