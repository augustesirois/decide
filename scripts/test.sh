#!/bin/sh
# Check the proofs, build the program and run the LiteSVM tests against it.
set -e
cd "$(dirname "$0")/.."
lake build
lake env lean scripts/Axioms.lean
mkdir -p build
lake exe lean-svm build Program Program.entrypoint -o build/decide.so
ls -l build/decide.so
cd tests && cargo run --release --quiet -- ../build/decide.so ../fixtures
