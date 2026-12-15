import { analyze } from './analyze';

self.onmessage = ({ data: { name, bytes } }: MessageEvent<{ name: string; bytes: ArrayBuffer }>) => {
  try {
    self.postMessage({ data: analyze(name, new Uint8Array(bytes)) });
  } catch {
    self.postMessage({
      error: 'Could not read this chart. Check its format and timing, then try again.',
    });
  }
};
