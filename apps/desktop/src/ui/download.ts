// Hands a file the interface made to the browser's own download, which saves it to the
// Downloads folder (or asks where, if the browser is set to). Nothing is sent anywhere.
// The desktop build will need its own way to save; see docs/STATUS.md.

export function downloadFile(bytes: Uint8Array, fileName: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before the address is let go.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
