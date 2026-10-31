/** Triggers a client-side file download from a string. */
export function downloadTextFile(
  filename: string,
  contents: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Revoking immediately can cancel the download in some browsers; defer one tick.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
