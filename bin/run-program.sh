#!/usr/bin/env bash

# Synopsis:
# Run the program in a folder once, after bin/build-program.sh has built it.

# Arguments:
# $1: path to the folder that holds the program

# Environment:
# INTEROP_CALLS and INTEROP_REPLIES are the paths of two named pipes, set by the caller.
# The program inherits them, and its library uses them to talk to the caller.

# Output:
# The program's output, error output and exit code.

# Example:
# INTEROP_CALLS=/tmp/calls INTEROP_REPLIES=/tmp/replies ./bin/run-program.sh path/to/program/folder/

if [ $# != 1 ]; then
    echo "usage: ./bin/run-program.sh path/to/program/folder/" >&2
    exit 1
fi

# The program inherits this open end of the calls pipe, so a caller that reads
# the pipe until it closes also reads the program's calls.
if [ -n "${INTEROP_CALLS:-}" ]; then
    exec 9> "${INTEROP_CALLS}"
    printf '@launched\tprograms.stdout\tprograms.structured_errors\n' >&9
fi

base_dir=$(builtin cd "${BASH_SOURCE%/*}/.." || exit; pwd)
cd "$1" || exit 1

if [ ! -f build/output/Main/index.js ]; then
    echo "$1 has no built program. Run bin/build-program.sh first." >&2
    exit 1
fi

# bin/run-program.mjs runs `main`, and sends an error that stops it as @error_raised.
exec node --enable-source-maps "${base_dir}/bin/run-program.mjs" "${PWD}"
