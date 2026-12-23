// Peças dos e-mails: HTML em tabela com estilo embutido (Gmail, Outlook e apps de celular ignoram
// CSS moderno). Todo texto variável passa por escapeHtml; os links, também.
const COLORS = { ink: '#10243a', soft: '#3d5066', line: '#e2e8f0', page: '#f5f9fd', brand: '#417934', tint: '#f2faf0' };
const FONT = "font-family:Poppins,'Segoe UI',Helvetica,Arial,sans-serif;";

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ENTITIES[char]);

// Link de verdade ou nada: um valor inesperado no banco nunca vira href.
function safeUrl(url) {
  try {
    const parsed = new URL(String(url));
    return ['https:', 'http:'].includes(parsed.protocol) ? escapeHtml(parsed.href) : null;
  } catch { return null; }
}

const paragraph = html => `<p style="margin:0 0 16px;${FONT}font-size:16px;line-height:1.6;color:${COLORS.soft};">${html}</p>`;
const strong = value => `<strong style="color:${COLORS.ink};">${escapeHtml(value)}</strong>`;

function button({ label, url }) {
  const href = safeUrl(url);
  if (!href) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>
    <td style="border-radius:8px;background:${COLORS.brand};">
      <a href="${href}" style="display:inline-block;padding:14px 28px;${FONT}font-size:16px;font-weight:bold;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(label)}</a>
    </td></tr></table>`;
}

// Lista de fatos ("Quando", "Onde"...): [[rótulo, valor], ...]; valores vazios são omitidos.
function details(rows) {
  const lines = rows.filter(([, value]) => value).map(([label, value], index) => `<tr>
    <td valign="top" style="padding:${index ? 8 : 0}px 16px 0 0;${FONT}font-size:14px;line-height:1.5;color:${COLORS.soft};white-space:nowrap;">${escapeHtml(label)}</td>
    <td valign="top" style="padding:${index ? 8 : 0}px 0 0;${FONT}font-size:15px;line-height:1.5;font-weight:bold;color:${COLORS.ink};">${escapeHtml(value).replace(/\n/g, '<br>')}</td>
  </tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;background:${COLORS.tint};border-radius:8px;"><tr><td style="padding:20px 24px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">${lines}</table></td></tr></table>`;
}

function fallbackLink(url) {
  const href = safeUrl(url);
  if (!href) return '';
  return `<p style="margin:0;${FONT}font-size:13px;line-height:1.6;color:${COLORS.soft};">Se o botão não abrir, copie este endereço no navegador:<br><a href="${href}" style="color:${COLORS.brand};word-break:break-all;">${href}</a></p>`;
}

// preheader = frase que o app de e-mail mostra ao lado do assunto.
function layout({ title, preheader, body, footer }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.page};">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
    <tr><td style="padding:0 0 20px;${FONT}font-size:20px;font-weight:bold;color:${COLORS.ink};">Agendas<span style="color:${COLORS.brand};">PRO</span></td></tr>
    <tr><td style="background:#ffffff;border:1px solid ${COLORS.line};border-radius:12px;padding:32px 28px;">
      <h1 style="margin:0 0 16px;${FONT}font-size:22px;line-height:1.3;font-weight:bold;color:${COLORS.ink};">${escapeHtml(title)}</h1>
      ${body}
    </td></tr>
    <tr><td style="padding:20px 4px 0;${FONT}font-size:13px;line-height:1.6;color:${COLORS.soft};">${escapeHtml(footer)}</td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

module.exports = { layout, paragraph, strong, button, details, fallbackLink, escapeHtml, safeUrl };
