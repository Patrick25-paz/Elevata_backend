/**
 * Shared HTML shell for every Elevata email.
 *
 * Mirrors the sign-in page: square corners, brand-blue panel with the logo,
 * white content area, slate text and a quiet footer with Terms / Privacy.
 * Built with tables and inline styles so it renders the same in Gmail,
 * Outlook and Apple Mail.
 */

const SITE_URL = 'https://elevata.voltaleltd.com';
const LOGO_URL = 'https://res.cloudinary.com/vamxvage/image/upload/v1786182605/elevata_logo_new_nrtjnj.png';
/** Blue Elevata mark (transparent PNG, 227x187); shown on a white tile in the blue header. */
export const ACCOUNT_LOGO_URL = 'https://res.cloudinary.com/vamxvage/image/upload/v1795691025/elevata_yiwnoa.png';
const SUPPORT_EMAIL = 'info@voltaleltd.com';

const C = {
  brand: '#2998d6',
  brandStrong: '#186f9f',
  brandSoft: '#eaf5fb',
  brandLine: '#bfe0f2',
  ink: '#0f172a',
  body: '#475569',
  muted: '#94a3b8',
  line: '#e2e8f0',
  surface: '#f8fafc',
};

const HEADING_FONT = "'Plus Jakarta Sans', 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif";
const BODY_FONT = "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif";
const MONO_FONT = "'SF Mono', Menlo, Consolas, 'Courier New', monospace";

export const escapeHtml = (value = '') => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

/** A paragraph in body text style. `html` is trusted markup. */
export const paragraph = (html, { muted = false, size = 15 } = {}) =>
  `<p style="margin:0 0 16px 0;font-family:${BODY_FONT};font-size:${size}px;line-height:1.65;color:${muted ? C.muted : C.body};">${html}</p>`;

/** The large one-time code block, like the highlighted panel on the auth pages. */
export const codeBlock = (label, code) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;border-collapse:collapse;">
    <tr>
      <td style="background:${C.brandSoft};border:1px solid ${C.brandLine};border-left:4px solid ${C.brand};padding:22px 24px;">
        <div style="font-family:${BODY_FONT};font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${C.brandStrong};margin:0 0 10px 0;">${escapeHtml(label)}</div>
        <div style="font-family:${MONO_FONT};font-size:34px;font-weight:700;letter-spacing:10px;color:${C.ink};line-height:1.1;">${escapeHtml(code)}</div>
      </td>
    </tr>
  </table>`;

/** A single highlighted value (e.g. a complaint reference). */
export const highlight = (label, value) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;border-collapse:collapse;">
    <tr>
      <td style="background:${C.brandSoft};border:1px solid ${C.brandLine};border-left:4px solid ${C.brand};padding:18px 22px;">
        <div style="font-family:${BODY_FONT};font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${C.brandStrong};margin:0 0 6px 0;">${escapeHtml(label)}</div>
        <div style="font-family:${MONO_FONT};font-size:18px;font-weight:700;letter-spacing:1px;color:${C.ink};">${escapeHtml(value)}</div>
      </td>
    </tr>
  </table>`;

/** Label / value table. Rows with an empty value are skipped. Values are escaped. */
export const detailsTable = (rows) => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;border-collapse:collapse;border:1px solid ${C.line};">
    ${rows.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value], i) => `
    <tr>
      <td valign="top" style="width:38%;padding:11px 14px;background:${C.surface};border-top:${i ? `1px solid ${C.line}` : '0'};font-family:${BODY_FONT};font-size:12px;font-weight:600;color:${C.body};">${escapeHtml(label)}</td>
      <td valign="top" style="padding:11px 14px;border-top:${i ? `1px solid ${C.line}` : '0'};border-left:1px solid ${C.line};font-family:${BODY_FONT};font-size:14px;line-height:1.55;color:${C.ink};white-space:pre-wrap;word-break:break-word;">${escapeHtml(value)}</td>
    </tr>`).join('')}
  </table>`;

/**
 * Wraps content in the Elevata email shell.
 * @param {object} p
 * @param {string} p.title - Main heading (plain text)
 * @param {string} [p.eyebrow] - Small uppercase label above the heading (plain text)
 * @param {string} [p.preheader] - Inbox preview text (plain text)
 * @param {string} p.content - Body markup (trusted HTML built with the helpers above)
 * @param {string} [p.logoUrl] - Blue logo to show on a white tile instead of the default logo
 */
export function renderEmail({ title, eyebrow, preheader = '', content, logoUrl }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <title>${escapeHtml(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet" />
  <style>
    @media (max-width: 620px) {
      .el-pad { padding-left: 24px !important; padding-right: 24px !important; }
      .el-title { font-size: 22px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:${C.surface};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.surface};border-collapse:collapse;">
    <tr>
      <td align="center" style="padding:40px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;border-collapse:collapse;background:#ffffff;border:1px solid ${C.line};">

          <!-- Brand panel -->
          <tr>
            <td class="el-pad" style="background:${C.brand};padding:28px 40px;">
              <a href="${SITE_URL}/home" style="text-decoration:none;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td valign="middle" style="padding-right:12px;">${logoUrl
                      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td align="center" valign="middle" width="48" height="48" style="width:48px;height:48px;background:#ffffff;"><img src="${logoUrl}" width="39" height="32" alt="Elevata" style="display:block;border:0;width:39px;height:32px;margin:0 auto;" /></td></tr></table>`
                      : `<img src="${LOGO_URL}" width="36" height="36" alt="Elevata" style="display:block;border:0;width:36px;height:36px;" />`}</td>
                    <td valign="middle" style="font-family:${HEADING_FONT};font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#ffffff;">Elevata</td>
                  </tr>
                </table>
              </a>
              <div style="height:1px;line-height:1px;font-size:1px;background:rgba(255,255,255,0.25);margin:22px 0 18px 0;">&nbsp;</div>
              <div style="font-family:${BODY_FONT};font-size:13px;line-height:1.5;color:rgba(255,255,255,0.85);">We help small businesses grow with smarter finance.</div>
            </td>
          </tr>

          <!-- Content -->
          <tr>
            <td class="el-pad" style="padding:40px 40px 16px 40px;">
              ${eyebrow ? `<div style="font-family:${BODY_FONT};font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${C.brand};margin:0 0 10px 0;">${escapeHtml(eyebrow)}</div>` : ''}
              <h1 class="el-title" style="margin:0 0 16px 0;font-family:${HEADING_FONT};font-size:26px;line-height:1.25;font-weight:700;letter-spacing:-0.02em;color:${C.ink};">${escapeHtml(title)}</h1>
              ${content}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td class="el-pad" style="padding:0 40px 32px 40px;">
              <div style="height:1px;line-height:1px;font-size:1px;background:${C.line};margin:8px 0 20px 0;">&nbsp;</div>
              <p style="margin:0 0 10px 0;font-family:${BODY_FONT};font-size:13px;line-height:1.6;color:${C.body};">
                Need help? Contact us at <a href="mailto:${SUPPORT_EMAIL}" style="color:${C.brand};font-weight:600;text-decoration:none;">${SUPPORT_EMAIL}</a>
              </p>
              <p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:1.6;color:${C.muted};">
                <a href="${SITE_URL}/terms" style="color:${C.muted};text-decoration:none;">Terms &amp; Conditions</a>
                &nbsp;&bull;&nbsp;
                <a href="${SITE_URL}/privacy" style="color:${C.muted};text-decoration:none;">Privacy Policy</a>
                <br />&copy; ${new Date().getFullYear()} Elevata &middot; Kigali, Rwanda
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
