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
After the first build, the script runs it with the path of its copy of the code and the path of the compiler's output, then builds the copy again.

`./bin/run-program.sh <program-dir>` runs the built `main` once with `node --enable-source-maps`.
The caller sets `INTEROP_CALLS` and `INTEROP_REPLIES` to the paths of two named pipes before it starts the script.
The program inherits them, and its library uses them to send each call to the caller and read the reply.
The program's output, error output and exit code are its own.

`bin/build-program.sh` and `bin/run-program.sh` each start by sending one line on the calls pipe, which names the runner's feature: `@launched`, then `programs.stdout`, separated by tabs.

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
