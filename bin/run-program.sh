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

base_dir=$(builtin cd "${BASH_SOURCE%/*}/.." || exit; pwd)
cd "$1" || exit 1

# The program inherits this open end of the calls pipe, so a caller that reads
# the pipe until it closes also reads the program's calls, and its prints.
# bin/build-program.sh leaves build/stdout-per-line if the prints of the program it built know their lines.
preload=()
if [ -n "${INTEROP_CALLS:-}" ]; then
    exec 9> "${INTEROP_CALLS}"
    if [ -f build/stdout-per-line ]; then
        printf '@launched\tprograms.stdout\tprograms.stdout_per_line\n' >&9
        preload=(--import "${base_dir}/stdout-per-line/stdout.mjs")
    else
        printf '@launched\tprograms.stdout\n' >&9
    fi
fi

if [ ! -f build/output/Main/index.js ]; then
    echo "$1 has no built program. Run bin/build-program.sh first." >&2
    exit 1
fi

exec node --enable-source-maps "${preload[@]}" --input-type=module \
    --eval 'import { main } from "./build/output/Main/index.js"; main();'
