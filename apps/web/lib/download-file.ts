/**
 * One browser "save this text as a file" for the whole app. Four screens had their own copy
 * (alert exports, LNPR visit exports, device certificates, Redis publisher handoffs) and they
 * had already drifted on whether the anchor is attached to the document before it is clicked.
 * Attaching it is the compatible answer, so that is the one everybody gets.
 */
export function downloadTextFile(
  filename: string,
  text: string,
  type = 'text/plain;charset=utf-8',
) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
