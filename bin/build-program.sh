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

# Each rewrite below changes the copy of Main.purs without moving any line, and
# finds the names it changes in the first build's corefn.json. After each one,
# bin/positions.mjs moves the positions in that corefn.json to match the copy,
# so the program is built only once more, with every rewrite. If the copy
# changes in a way bin/positions.mjs can't follow, the copy is built to get
# its own positions. The first build was of the code as it was written, so its
# errors are the ones that were printed.
cp src/Main.purs Main.purs.as-written
cp output/Main/corefn.json corefn.as-written.json
mkdir -p positions/Main
cp corefn.as-written.json positions/Main/corefn.json
positions() {
    node "${base_dir}/bin/positions.mjs" Main.purs.as-written corefn.as-written.json src/Main.purs positions/Main/corefn.json 2> /dev/null && return 0
    build
    [ ${exit_code} -eq 0 ] && cp output/Main/corefn.json positions/Main/corefn.json
}

# PureScript gives a function no way to learn the line it was named on.
# A library that needs the line can put preprocess.mjs in the folder.
# It gets the path of the copy of the code and the path of a folder that
# holds the compiler's Main/corefn.json for it, and changes the copy.
# If the changed copy doesn't compile, the code as it was written is built.
preprocessed=false
if [ -f "${program_dir}/preprocess.mjs" ]; then
    if node "${program_dir}/preprocess.mjs" "${build_dir}/src" "${build_dir}/positions" >&2 && positions; then
        preprocessed=true
    else
        cp Main.purs.as-written src/Main.purs
        cp corefn.as-written.json positions/Main/corefn.json
    fi
fi

# stdout-per-line/rewrite.mjs gives each print in the copy of Main.purs the line
# it is on, without moving any line, and bin/run-program.sh sends each print as
# @stdout_written. If the changed copy doesn't compile, the program is built
# without it, and bin/run-program.sh leaves programs.stdout_per_line out of its features.
build_rewritten() {
    if [ -f stdout-per-line ]; then
        rm stdout-per-line
    fi
    cp src/Main.purs Main.purs.before-stdout
    cp "${base_dir}"/stdout-per-line/WorldsStdout.purs "${base_dir}"/stdout-per-line/WorldsStdout.js src/
    stdout_changed=false
    if node "${base_dir}/stdout-per-line/rewrite.mjs" src positions 2> /dev/null; then
        if cmp -s src/Main.purs Main.purs.before-stdout; then
            # The code has no prints to change.
            rm src/WorldsStdout.purs src/WorldsStdout.js
            touch stdout-per-line
        else
            stdout_changed=true
            touch stdout-per-line
        fi
    fi
    if [ ! -f stdout-per-line ]; then
        cp Main.purs.before-stdout src/Main.purs
        rm src/WorldsStdout.purs src/WorldsStdout.js
    fi
    build
    if [ ${exit_code} -ne 0 ] && ${stdout_changed}; then
        rm stdout-per-line
        cp Main.purs.before-stdout src/Main.purs
        rm src/WorldsStdout.purs src/WorldsStdout.js
        rm -rf output/WorldsStdout
        build
    fi
}

build_rewritten
if [ ${exit_code} -ne 0 ] && ${preprocessed}; then
    cp Main.purs.as-written src/Main.purs
    cp corefn.as-written.json positions/Main/corefn.json
    build_rewritten
fi
[ ${exit_code} -ne 0 ] && print_errors

exit ${exit_code}
