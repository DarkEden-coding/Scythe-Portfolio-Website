// GLTFExporter reads its output Blob with FileReader, which Node lacks. This is just enough of it.

class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onload: (() => void) | null = null;
  onloadend: (() => void) | null = null;

  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => this.done(buffer));
  }

  readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) =>
      this.done(`data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buffer).toString('base64')}`),
    );
  }

  private done(result: ArrayBuffer | string): void {
    this.result = result;
    this.onload?.();
    this.onloadend?.();
  }
}

globalThis.FileReader ??= NodeFileReader as unknown as typeof FileReader;
