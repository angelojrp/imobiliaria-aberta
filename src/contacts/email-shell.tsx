import { contrastColor, type SiteIdentity } from "../site/settings.js";
import { logoImage } from "../views/images.js";
import { IDENTITY_PREFIX } from "../views/site.js";
import { absolute, FONT, INK, MUTED } from "./confirmation.js";

/** Moldura com a marca do site: cabeçalho na cor do site, corpo e rodapé. */
export async function emailShell({
  identity,
  baseUrl,
  title,
  body,
  footer,
}: {
  identity: SiteIdentity;
  baseUrl: string;
  title: string;
  body: JSX.Element;
  footer: JSX.Element;
}): Promise<string> {
  const accent = identity.color;
  const onAccent = contrastColor(accent);
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 36) : undefined;
  return `<!doctype html>${await (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title safe>{title}</title>
      </head>
      <body style={`margin:0;padding:0;background:#f2f4f7;${FONT}`}>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td align="center" style="padding:16px">
              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden"
              >
                <tr>
                  <td style={`background:${accent};padding:16px 24px;color:${onAccent};${FONT}`}>
                    {logo ? (
                      <img
                        src={absolute(baseUrl, logo.src)}
                        width={logo.width}
                        height={logo.height}
                        alt={identity.name}
                        style="display:block;border:0"
                      />
                    ) : (
                      <span style="font-size:20px;font-weight:bold" safe>
                        {identity.name}
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td style={`padding:24px;color:${INK};${FONT}`}>{body}</td>
                </tr>
                <tr>
                  <td
                    style={`padding:16px 24px 24px;border-top:1px solid #d9dee6;font-size:12px;line-height:1.6;color:${MUTED};${FONT}`}
                  >
                    {footer}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  )}`;
}

/** Botão na cor do site. */
export function EmailButton({
  href,
  label,
  accent,
}: {
  href: string;
  label: string;
  accent: string;
}) {
  return (
    <a
      href={href}
      style={`display:inline-block;background:${accent};color:${contrastColor(accent)};padding:12px 20px;border-radius:6px;font-size:15px;font-weight:bold;text-decoration:none`}
      safe
    >
      {label}
    </a>
  );
}
