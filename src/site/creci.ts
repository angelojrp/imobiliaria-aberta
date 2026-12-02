/** Formato orientado nos campos de CRECI do painel (Equipe, perfil e página Sobre). */
export const CRECI_PLACEHOLDER = "CRECI-BA 12345-F";

/**
 * Texto do CRECI para exibir com o rótulo: se o valor já começa com "CRECI"
 * (ex.: "CRECI-BA 23456-F"), não repete o prefixo; senão, acrescenta "CRECI ".
 */
export function formatCreci(value: string): string {
  const creci = value.trim();
  return /^creci(?![\p{L}\p{N}])/iu.test(creci) ? creci : `CRECI ${creci}`;
}
