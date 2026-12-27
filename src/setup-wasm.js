import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
let initialized = false;

/**
 * Lazily configure ONNX Runtime WASM fallback without crashing on ARM / musl /
 * Termux environments where `onnxruntime-node` native binaries are unavailable.
 */
export async function initWasmRuntime() {
  if (initialized) return true;
  initialized = true;

  try {
    const onnxWebPath = require.resolve('onnxruntime-web');
    const wasmDir = path.dirname(onnxWebPath);

    try {
      const ONNX_NODE = await import('onnxruntime-node');
      const ONNX_WEB = await import('onnxruntime-web/webgpu');
      if (ONNX_NODE?.InferenceSession && ONNX_WEB?.InferenceSession?.create) {
        ONNX_NODE.InferenceSession.create = ONNX_WEB.InferenceSession.create;
      }
    } catch (_) {
      // Native onnxruntime-node is optional on ARM/mobile; transformers/fallback handles it cleanly.
    }

    const originalCreateObjectURL = URL.createObjectURL;
    if (typeof originalCreateObjectURL === 'function') {
      URL.createObjectURL = (blob) => {
        const type = blob?.type || '';
        if (type.includes('javascript') || type.includes('mjs')) {
          const filePath = path.join(wasmDir, 'ort-wasm-simd-threaded.asyncify.mjs');
          if (fs.existsSync(filePath)) {
            return pathToFileURL(filePath).href;
          }
        }
        return originalCreateObjectURL(blob);
      };
    }

    const readLocalFile = (filePath) => {
      const normalized = path.normalize(filePath);
      const buffer = fs.readFileSync(normalized);
      let contentType = 'application/octet-stream';
      if (normalized.endsWith('.wasm')) contentType = 'application/wasm';
      else if (normalized.endsWith('.mjs') || normalized.endsWith('.js')) contentType = 'text/javascript';
      else if (normalized.endsWith('.onnx') || normalized.endsWith('.ort')) contentType = 'application/octet-stream';
      return new Response(buffer, {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': contentType }
      });
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      const urlStr = typeof url === 'string' ? url : url.url;

      if (urlStr.includes('onnxruntime-web') || urlStr.includes('ort-wasm')) {
        const filename = urlStr.split('/').pop().split('?')[0].split('#')[0];
        return readLocalFile(path.join(wasmDir, filename));
      }

      if (urlStr.startsWith('file://')) {
        return readLocalFile(fileURLToPath(urlStr));
      }

      if (!urlStr.startsWith('http://') && !urlStr.startsWith('https://') && !urlStr.startsWith('data:')) {
        return readLocalFile(urlStr);
      }

      return originalFetch(url, options);
    };
    return true;
  } catch (_) {
    return false;
  }
}
