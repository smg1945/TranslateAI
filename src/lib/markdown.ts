// Minimal, safe markdown -> HTML rendering for the sidebar panes.
//
// SECURITY: every renderer escapes the raw text BEFORE applying markdown
// transforms. The source strings come from LLM output and from YouTube caption
// data (third-party controlled), so injecting them into innerHTML unescaped is a
// DOM-XSS vector. After escaping, the only tags in the output are the ones these
// functions add themselves.

const H3_STYLE = 'margin-top:16px; margin-bottom:8px; font-size:15px; font-weight: 600;';
const H2_STYLE =
  'margin-top:20px; margin-bottom:10px; font-size:16px; border-bottom:1px solid #eee; padding-bottom:4px; font-weight: 600;';
const LI_STYLE = 'margin-bottom:6px;';
const UL_STYLE = 'padding-left:20px; margin-top:8px; margin-bottom:16px;';

/** Escape the five HTML-significant characters. */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Render a block of markdown (headings, bullet lists, bold, line breaks). */
export function renderMarkdown(md: string): string {
  let html = escapeHtml(md)
    .replace(/^### (.*$)/gim, `<h3 style="${H3_STYLE}">$1</h3>`)
    .replace(/^## (.*$)/gim, `<h2 style="${H2_STYLE}">$1</h2>`)
    .replace(/^- (.*$)/gim, `<li style="${LI_STYLE}">$1</li>`)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');

  html = html.replace(
    /(<li.*?>.*?<\/li>(\s*<br>\s*)?)+/g,
    (matched) => `<ul style="${UL_STYLE}">${matched.replace(/<br>/g, '')}</ul>`,
  );

  return html;
}

/** Render an inline chat/answer string (bold + line breaks only). */
export function formatInlineMarkdown(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}
