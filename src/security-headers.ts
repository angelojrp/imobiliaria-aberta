/**
 * Cabeçalhos de segurança de toda resposta, além dos de src/app.ts e da CSP
 * (src/csp.ts), #580.
 */

/**
 * Prazo inicial do HSTS: um dia. Curto para um certificado vencido ou uma
 * mudança de hospedagem não prender o visitante por meses.
 */
export const HSTS_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * Só vai com BASE_URL em HTTPS. Sem includeSubDomains e sem preload: o domínio é
 * do corretor e os subdomínios podem ter outros usos.
 */
export const STRICT_TRANSPORT_SECURITY = `max-age=${HSTS_MAX_AGE_SECONDS}`;

/**
 * Recursos do navegador desligados porque o site não os usa. "Usar onde estou"
 * (assets/localizacao.js) precisa da localização no próprio site. Passkey, copiar,
 * compartilhar e o que o vídeo e o tour incorporados pedem (src/catalog/media-links.ts:
 * autoplay, tela cheia, sensores de movimento) ficam no padrão do navegador.
 */
export const PERMISSIONS_POLICY = [
  "camera=()",
  "display-capture=()",
  "geolocation=(self)",
  "hid=()",
  "idle-detection=()",
  "magnetometer=()",
  "microphone=()",
  "midi=()",
  "payment=()",
  "screen-wake-lock=()",
  "serial=()",
  "usb=()",
].join(", ");
