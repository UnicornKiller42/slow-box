#!/bin/sh
# Rebuild slowbox.wasm from the Zig sources and run the maths tests.
set -e
cd "$(dirname "$0")"
zig test -O ReleaseFast zig/bigint.zig
zig build-exe zig/wasm.zig -target wasm32-freestanding -O ReleaseFast -fno-entry -rdynamic -fstrip --name slowbox
rm -f slowbox.wasm.o
chmod -x slowbox.wasm
ls -l slowbox.wasm
