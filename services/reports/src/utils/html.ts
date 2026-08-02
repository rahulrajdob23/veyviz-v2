// One HTML escaper for every report renderer. The email renderer and the
// enterprise HTML renderer each carried their own copy escaping the same five
// characters; two escapers is two chances for one of them to miss a character.

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown) {
  return String(value).replace(/[&<>"']/g, (character) => HTML_ENTITIES[character] ?? character);
}
