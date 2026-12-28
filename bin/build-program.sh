#!/usr/bin/env bash

# Synopsis:
# Build the program in a folder once, so bin/run-program.sh can run it any number of times.

# Arguments:
# $1: path to the folder that holds the program, with Main.purs as its entry module

# Output:
# Nothing if the program compiles.
# Otherwise the compiler's errors on the error output, each with its file, line and column, and the compiler's exit code.
# The built program is left in the folder, as build/output/Main/index.js.

# Example:
# ./bin/build-program.sh path/to/program/folder/

set -u

if [ $# != 1 ]; then
    echo "usage: ./bin/build-program.sh path/to/program/folder/" >&2
    exit 1
fi

if [ -n "${INTEROP_CALLS:-}" ]; then
    printf '@launched\tprograms.stdout\n' > "${INTEROP_CALLS}"
fi

base_dir=$(builtin cd "${BASH_SOURCE%/*}/.." || exit; pwd)
pre_compiled="${base_dir}/pre-compiled"
program_dir=$(realpath "${1%/}") || exit 1
build_dir="${program_dir}/build"

# The build works on a copy of the code: the modules and their foreign JavaScript files.
mkdir -p "${build_dir}/src" || exit 1
cd "${build_dir}" || exit 1
cp "${program_dir}"/*.purs src/ || exit 1
for foreign in "${program_dir}"/*.js; do
    [ -f "${foreign}" ] && cp "${foreign}" src/
done

# The pre-compiled packages are reused as they are in bin/run.sh.
# `cp -p` preserves the timestamps of `output/`, or `purs` would compile every package again.
if [ ! -d output ]; then
    cp -R -p "${pre_compiled}/output" output || exit 1
fi
# `purs` finds the packages' sources by the paths it first compiled them under.
ln -sfn "${pre_compiled}/.spago" .spago

# The pre-compiled project has a Main of its own, which must never run in place of the program's.
rm -rf output/Main

# The source maps let Node name lines of the .purs files in a stack.
build() {
    result=$("${pre_compiled}/node_modules/.bin/purs" compile --json-errors --codegen corefn,js,sourcemaps \
        'src/*.purs' '.spago/p/*/src/**/*.purs' 2> build.log)
    exit_code=$?
}

# Warnings are left out, as they are from a test run's results.
print_errors() {
    jq --raw-output '
        .errors[]
        | (.filename // "" | sub("^.*/"; "")) as $file
        | "Error" + (if .position then " at \($file):\(.position.startLine):\(.position.startColumn)" else "" end) + "\n",
          (.message | sub("\\s+$"; "")),
          "\n  See \(.errorLink) for more information.\n"
    ' <<< "${result}" >&2 2> /dev/null || {
        cat build.log >&2
        printf '%s\n' "${result}" >&2
    }
}

build
if [ ${exit_code} -ne 0 ]; then
    print_errors
    exit ${exit_code}
fi

# PureScript gives a function no way to learn the line it was named on.
# A library that needs the line can put preprocess.mjs in the folder.
# It gets the path of the copy of the code and the path of the compiler's
# output, and changes the copy, and the program is built again. The first
# build was of the code as it was written, so its errors are the ones that
# were printed. If the changed copy doesn't compile, the code as it was
# written is built again.
if [ -f "${program_dir}/preprocess.mjs" ]; then
    node "${program_dir}/preprocess.mjs" "${build_dir}/src" "${build_dir}/output" >&2 && build
    if [ ${exit_code} -ne 0 ]; then
        cp "${program_dir}/Main.purs" src/Main.purs
        build
        [ ${exit_code} -ne 0 ] && print_errors
    fi
fi

if [ ${exit_code} -ne 0 ]; then
    exit ${exit_code}
fi

# trace-program/rewrite.mjs adds tracer calls to the copy of Main.purs without
# moving any line, so that the program reports each line it runs and each name
# it binds. If the traced copy doesn't compile, the rewrite runs once more and
# leaves alone the lines the compiler named. If that copy doesn't compile
# either, the program is built without the calls, and bin/run-program.sh
# leaves programs.executed_lines out of its features.
if [ -f traced ]; then
    rm traced
fi
cp src/Main.purs Main.purs.before-trace
cp "${base_dir}"/trace-program/WorldsTrace.purs "${base_dir}"/trace-program/WorldsTrace.js src/
trace() {
    cp Main.purs.before-trace src/Main.purs
    node "${base_dir}/trace-program/rewrite.mjs" src output "$1" 2> /dev/null && build
}
if trace ""; then
    if [ ${exit_code} -ne 0 ]; then
        error_lines=$(jq -r '[.errors[] | select(.position) | .position.startLine] | unique | join(",")' <<< "${result}" 2> /dev/null)
        trace "${error_lines}"
    fi
fi
if [ ${exit_code} -eq 0 ] && grep -q '^import WorldsTrace ' src/Main.purs; then
    touch traced
else
    cp Main.purs.before-trace src/Main.purs
    rm src/WorldsTrace.purs src/WorldsTrace.js
    rm -rf output/WorldsTrace
    build
    [ ${exit_code} -ne 0 ] && print_errors
fi

exit ${exit_code}
