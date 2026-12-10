/**
 * Serviços de notificação dos navegadores aceitos (#234, ADR-022 §2).
 *
 * O endereço do aparelho (`endpoint`) vem do navegador de quem está no painel,
 * e o servidor faz um POST nele a cada aviso. Sem uma lista fechada, uma pessoa
 * com acesso ao painel levaria o servidor a chamar o endereço que quisesse.
 * Por isso só entram os serviços dos navegadores conhecidos, sempre em `https`,
 * na porta padrão e sem usuário e senha. A conexão ainda passa pelas proteções
 * de rede de `safePost` (IP conferido na conexão, sem redirecionamento).
 *
 * Navegador novo: acrescente o serviço aqui, com a fonte, e um teste.
 */
const PUSH_SERVICES: readonly { host: string; subdomains: boolean; browsers: string }[] = [
  // Firebase Cloud Messaging: Chrome, Edge no Android, Samsung Internet, Opera, Brave.
  { host: "fcm.googleapis.com", subdomains: false, browsers: "Chrome e derivados" },
  // Mozilla Push Service (autopush).
  { host: "push.services.mozilla.com", subdomains: true, browsers: "Firefox" },
  // Apple Push Notification service para a Web: Safari e o aplicativo instalado no iPhone.
  { host: "push.apple.com", subdomains: true, browsers: "Safari" },
  // Windows Push Notification Services.
  { host: "notify.windows.com", subdomains: true, browsers: "Edge no Windows" },
];

/** Tamanho máximo do endereço aceito; os serviços conhecidos ficam bem abaixo. */
export const MAX_ENDPOINT_LENGTH = 2048;

/**
 * Confere o endereço do aparelho e o devolve normalizado, ou null. Compara o
 * nome inteiro ou um subdomínio dele, nunca um trecho: `fcm.googleapis.com.exemplo.test`
 * e `xfcm.googleapis.com` ficam de fora.
 */
export function parsePushEndpoint(address: string): URL | null {
  if (address.length === 0 || address.length > MAX_ENDPOINT_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port !== "") return null;
  if (url.username !== "" || url.password !== "") return null;
  const host = url.hostname.toLowerCase();
  const known = PUSH_SERVICES.some(
    (service) => host === service.host || (service.subdomains && host.endsWith(`.${service.host}`)),
  );
  return known ? url : null;
}
