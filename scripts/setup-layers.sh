#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 -m venv .layers
.layers/bin/pip install rapidocr-onnxruntime==1.4.4 numpy==1.26.4 opencv-python==4.11.0.86 onnxruntime==1.32.0
.layers/bin/pip uninstall -y opencv-python
.layers/bin/pip install --force-reinstall --no-deps opencv-python-headless==4.11.0.86
curl -fsSL https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx -o .layers/u2netp.onnx
echo '8e83ca70e441ab06c318d82300c84806  .layers/u2netp.onnx' | md5sum -c -
