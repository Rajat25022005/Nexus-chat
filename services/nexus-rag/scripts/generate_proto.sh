#!/usr/bin/env bash
# Generate Python gRPC stubs from proto definitions.
# Run from the repo root: ./services/nexus-rag/scripts/generate_proto.sh
# Or from the service directory: ./scripts/generate_proto.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_DIR="$(dirname "$SCRIPT_DIR")"
REPO_ROOT="$(cd "$SERVICE_DIR/../.." && pwd)"

PROTO_DIR="$REPO_ROOT/proto"
OUT_DIR="$SERVICE_DIR/app/proto_gen"
LEGACY_OUT_DIR="$SERVICE_DIR/proto_out"

PYTHON_BIN="python3"
if [ -f "$SERVICE_DIR/.venv/bin/python" ]; then
    PYTHON_BIN="$SERVICE_DIR/.venv/bin/python"
fi

echo "=== nexus-rag: Generating Python gRPC stubs ==="
echo "  Proto source: $PROTO_DIR"
echo "  Output dir:   $OUT_DIR"

mkdir -p "$OUT_DIR" "$LEGACY_OUT_DIR"

"$PYTHON_BIN" -m grpc_tools.protoc \
    -I"$PROTO_DIR/rag" \
    --python_out="$OUT_DIR" \
    --grpc_python_out="$OUT_DIR" \
    "$PROTO_DIR/rag/rag.proto"

touch "$OUT_DIR/__init__.py"
cp "$OUT_DIR"/* "$LEGACY_OUT_DIR"/

echo "=== Proto stubs generated successfully ==="
ls -la "$OUT_DIR"
