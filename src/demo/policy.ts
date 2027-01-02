/**
 * O que o visitante pode gravar no painel da demonstração (#224, ADR-017 §2).
 * A chave é o método e o endereço registrado da rota (routeOptions.url), e não a
 * URL pedida: a forma de escrever o endereço não contorna a regra.
 *
 * Toda gravação fora de DEMO_ALLOWED_WRITES fica fechada, inclusive a de uma rota
 * nova. DEMO_CLOSED_WRITES só existe para o teste (test/demo-panel.test.ts) acusar
 * a rota de gravação que ninguém classificou.
 */

/** Gravações liberadas: o visitante usa o painel, e a restauração desfaz tudo. */
export const DEMO_ALLOWED_WRITES: readonly string[] = [
  // Entrada por perfil e saída.
  "POST /demonstracao/entrar/:profile",
  // Restauração na hora, com o token de DEMO_RESTORE_TOKEN (sem corpo).
  "POST /demonstracao/restaurar",
  "POST /painel/sair",
  // Início e pendências.
  "POST /painel/pendencias/prazo",
  "POST /painel/pendencias/contatos-parados",
  "POST /painel/pendencias/creci/dispensar",
  "POST /painel/site/sobre/aviso-creci",
  "POST /painel/novidades/lida",
  // Minha conta: nome e foto (a foto enviada vira uma foto de exemplo).
  "POST /painel/perfil",
  "POST /painel/perfil/foto",
  "POST /painel/perfil/foto/remover",
  // Imóveis, ofertas, fotos e proprietário.
  "POST /painel/imoveis",
  "POST /painel/imoveis/:id/dados",
  "POST /painel/imoveis/:id/localizacao",
  "POST /painel/imoveis/:id/midia",
  "POST /painel/imoveis/:id/ofertas",
  "POST /painel/imoveis/:id/ofertas/:offerId",
  "POST /painel/imoveis/:id/ofertas/:offerId/publicar",
  "POST /painel/imoveis/:id/ofertas/:offerId/retirar",
  "POST /painel/imoveis/:id/ofertas/:offerId/disponivel",
  "POST /painel/imoveis/:id/ofertas/:offerId/indisponivel",
  "POST /painel/imoveis/:id/responsavel",
  "POST /painel/imoveis/:id/autorizacao",
  "POST /painel/imoveis/:id/proprietario",
  "POST /painel/imoveis/:id/proprietario/apagar",
  "POST /painel/imoveis/:id/proprietario/parceria",
  "POST /painel/imoveis/:id/proprietario/parceria/apagar",
  "POST /painel/imoveis/:id/fotos",
  "POST /painel/imoveis/:id/fotos/:photoId/substituir",
  "POST /painel/imoveis/:id/fotos/:photoId/subir",
  "POST /painel/imoveis/:id/fotos/:photoId/descer",
  "POST /painel/imoveis/:id/fotos/:photoId/principal",
  "POST /painel/imoveis/:id/fotos/:photoId/enquadrar",
  "POST /painel/imoveis/:id/fotos/:photoId/remover",
  "POST /painel/imoveis/campos",
  "POST /painel/imoveis/campos/:attributeId",
  "POST /painel/imoveis/campos/:attributeId/excluir",
  "POST /painel/imoveis/bairros",
  "POST /painel/imoveis/bairros/:neighborhoodId",
  "POST /painel/imoveis/bairros/:neighborhoodId/unir",
  "POST /painel/imoveis/bairros/:neighborhoodId/excluir",
  // Prévia dos termos (#484): mostra o texto digitado e não grava nada.
  "POST /painel/configuracoes/termos/:kind/previa",
  // Contatos, agenda e demandas.
  "POST /painel/contatos/busca",
  "POST /painel/contatos/novo",
  "POST /painel/contatos/:id/responder",
  "POST /painel/contatos/:id/desfazer",
  "POST /painel/contatos/:id/etapa",
  "POST /painel/contatos/:id/responsavel",
  "POST /painel/contatos/:id/converter",
  "POST /painel/contatos/:id/apagar",
  "POST /painel/contatos/:id/retorno",
  "POST /painel/contatos/:id/nota",
  "POST /painel/contatos/:id/historico/:entrada/apagar",
  "POST /painel/contatos/:id/parceria",
  "POST /painel/contatos/:id/parceria/apagar",
  "POST /painel/atendimento/tarefas/nova",
  "POST /painel/atendimento/tarefas/:id/editar",
  "POST /painel/atendimento/tarefas/:id/concluir",
  "POST /painel/atendimento/tarefas/:id/reabrir",
  "POST /painel/atendimento/tarefas/:id/apagar",
  "POST /painel/agenda/horarios",
  "POST /painel/agenda/nova",
  "POST /painel/agenda/:id/remarcar",
  "POST /painel/agenda/:id/situacao",
  "POST /painel/agenda/:id/apagar",
  "POST /painel/clientes/busca",
  "POST /painel/clientes/nova",
  "POST /painel/clientes/ligar",
  "POST /painel/clientes/:id/desligar",
  "POST /painel/clientes/:id/editar",
  "POST /painel/clientes/:id/responsavel",
  "POST /painel/clientes/:id/apagar",
  "POST /painel/clientes/:id/retorno",
  "POST /painel/clientes/:id/nota",
  "POST /painel/clientes/:id/historico/:entrada/apagar",
  "POST /painel/clientes/:id/parceria",
  "POST /painel/clientes/:id/parceria/apagar",
  "POST /painel/demandas",
  "POST /painel/demandas/busca",
  "POST /painel/demandas/:demandId",
  "POST /painel/demandas/:demandId/encerrar",
  "POST /painel/demandas/:demandId/reabrir",
  "POST /painel/demandas/:demandId/renovar",
  "POST /painel/demandas/:demandId/apagar",
  // Modelos de mensagem do WhatsApp (#494): só mudam o texto dos links.
  "POST /painel/modelos/:situation",
  "POST /painel/modelos/:situation/restaurar",
  // Etapas dos funis e motivos de perda (#491): só aparecem no painel.
  "POST /painel/configuracoes/etapas/:list",
  "POST /painel/configuracoes/etapas/:list/:code",
  "POST /painel/configuracoes/etapas/:list/:code/subir",
  "POST /painel/configuracoes/etapas/:list/:code/descer",
  "POST /painel/configuracoes/etapas/:list/:code/desativar",
  "POST /painel/configuracoes/etapas/:list/:code/ativar",
  // Aparência do site, equipe e rodízio dos contatos.
  "POST /painel/site",
  "POST /painel/site/inicio",
  "POST /painel/site/canais",
  "POST /painel/site/atendimento",
  "POST /painel/site/sobre",
  "POST /painel/site/logotipo",
  "POST /painel/site/logotipo/remover",
  "POST /painel/site/capa",
  "POST /painel/site/capa/remover",
  "POST /painel/site/foto",
  "POST /painel/site/foto/remover",
  "POST /painel/site/foto-sobre",
  "POST /painel/site/foto-sobre/remover",
  "POST /painel/site/contatos",
  "POST /painel/site/equipe",
  "POST /painel/site/equipe/:id",
  "POST /painel/site/equipe/:id/subir",
  "POST /painel/site/equipe/:id/descer",
  "POST /painel/site/equipe/:id/foto",
  "POST /painel/site/equipe/:id/foto/remover",
  "POST /painel/site/equipe/:id/remover",
];

/** Gravações fechadas de propósito, com o motivo (tabela da #224). */
export const DEMO_CLOSED_WRITES: Readonly<Record<string, string>> = {
  // E-mail e convites: o site viraria um meio de enviar spam.
  "POST /painel/email": "e-mail",
  "POST /painel/resumo-semanal": "e-mail",
  "POST /painel/avisos-de-contato": "e-mail",
  "POST /painel/lembretes-de-tarefas": "e-mail",
  "POST /painel/seguranca/usuarios": "convites",
  "POST /painel/seguranca/usuarios/:id/convite": "convites",
  "POST /entrar/link": "e-mail",
  // Código do e-mail (#233): sem o e-mail do link, não há código para digitar.
  "POST /entrar/codigo": "e-mail",
  // Usuários, passkeys e conta Google: um visitante tiraria o acesso dos outros.
  "POST /painel/seguranca/usuarios/:id/remover": "usuários",
  "POST /painel/seguranca/usuarios/:id/encerrar-sessoes": "usuários",
  "POST /painel/seguranca/passkeys/:id/remover": "passkeys",
  // Aviso da segunda forma de entrada (#530): não aparece na demonstração.
  "POST /painel/segunda-entrada/adiar": "passkeys",
  "POST /painel/seguranca/sessoes/encerrar-todas": "sessões",
  "POST /painel/seguranca/sessoes/:id/encerrar": "sessões",
  "POST /painel/seguranca/google/vincular": "conta Google",
  "POST /painel/seguranca/google/desvincular": "conta Google",
  // Caminhos antigos (#330): só redirecionam para os novos, mas ficam fechados também.
  "POST /painel/seguranca/marketplace/vincular": "conta Google",
  "POST /painel/seguranca/marketplace/desvincular": "conta Google",
  "POST /api/auth/*": "autenticação",
  // Importar e exportar dados.
  "POST /painel/dados/importar": "importação",
  "POST /painel/dados/lembrete/adiar": "exportação",
  // Temas de fora (ADR-030): o arquivo do visitante ficaria no disco e na aparência do site.
  "POST /painel/site/temas/enviar": "instalação de temas",
  "POST /painel/site/temas/envio/:token/instalar": "instalação de temas",
  "POST /painel/site/temas/envio/:token/descartar": "instalação de temas",
  "POST /painel/site/temas/remover": "instalação de temas",
  // Marketplace, portais e serviços externos.
  "POST /painel/marketplace/conectar": "marketplace",
  "POST /painel/marketplace/iniciar": "marketplace",
  "POST /painel/marketplace/conexoes/:id/desligar": "marketplace",
  // Status da aprovação (#332): "Verificar agora" chama o marketplace; dispensar apaga a linha.
  "POST /painel/marketplace/conexoes/:id/verificar": "marketplace",
  "POST /painel/marketplace/conexoes/:id/dispensar": "marketplace",
  "POST /painel/marketplace/ofertas": "marketplace",
  // Link do assistente no site (#302): o visitante não escolhe o que o site público anuncia.
  "POST /painel/marketplace/assistente": "marketplace",
  // Autorização de marketplaces pelo OAuth (#323): emite a chave do feed.
  "POST /oauth/authorize": "marketplace",
  "POST /oauth/token": "marketplace",
  "POST /oauth/revoke": "marketplace",
  "POST /painel/portais/adicionar": "chave dos portais",
  "POST /painel/portais/:id/nome": "portais",
  "POST /painel/portais/:id/chave": "chave dos portais",
  "POST /painel/portais/:id/desligar": "chave dos portais",
  "POST /painel/portais/ofertas": "portais",
  "POST /painel/destinos/:id/ofertas": "portais",
  "POST /painel/estatisticas-anonimas/escolha": "envio ao projeto",
  // Só existem com AGENCY_DIRECTORY_URL e fora da demonstração (ADR-025 §2).
  "POST /painel/lista-de-imobiliarias/ligar": "lista pública",
  "POST /painel/lista-de-imobiliarias/desligar": "lista pública",
  // Termos (#484): a página de privacidade aceita links, e o endereço é o do projeto.
  "POST /painel/configuracoes/termos/:kind": "texto público com links",
  "POST /painel/configuracoes/termos/:kind/voltar": "texto público com links",
  "POST /painel/configuracoes/termos/:kind/manter": "texto público com links",
  "POST /painel/google": "verificação de domínio no Google",
  // Agentes de IA (#30): o acesso fica desligado e o endereço /mcp, fechado.
  "POST /painel/agentes/acesso": "agentes de IA",
  "POST /painel/agentes/ofertas": "agentes de IA",
  "POST /mcp": "agentes de IA",
  "DELETE /mcp": "agentes de IA",
  "POST /webmcp/search": "agentes de IA",
  // Avisos no celular (#234): cada aviso é uma chamada ao serviço de notificação do navegador.
  "POST /painel/avisos-no-celular/aparelhos": "serviço externo",
  "POST /painel/avisos-no-celular/conferir": "serviço externo",
  "POST /painel/avisos-no-celular/aparelhos/:id/testar": "serviço externo",
  "POST /painel/avisos-no-celular/aparelhos/:id/remover": "serviço externo",
  // Redes sociais (#464): guardaria a chave de um serviço externo e o chamaria.
  "POST /painel/redes-sociais/ligar/:integrator": "serviço externo",
  "POST /painel/redes-sociais/ligar/outro-servico": "serviço externo",
  "POST /painel/redes-sociais/ligar/outro-servico/autorizar": "serviço externo",
  "POST /painel/redes-sociais/conta": "serviço externo",
  "POST /painel/redes-sociais/verificar": "serviço externo",
  "POST /painel/redes-sociais/postagens": "serviço externo",
  "POST /painel/redes-sociais/postagens/:id/aprovar": "serviço externo",
  "POST /painel/redes-sociais/postagens/:id/dispensar": "serviço externo",
  "POST /painel/redes-sociais/postagens/:id/saiu": "serviço externo",
  "POST /painel/redes-sociais/postagens/:id/consultar": "serviço externo",
  "POST /painel/redes-sociais/postagens/:id/tratada": "serviço externo",
  "POST /painel/redes-sociais/desligar": "serviço externo",
  // Disparo externo das tarefas (#502): a demonstração tem o próprio (/demonstracao/restaurar).
  "POST /tarefas/executar": "chave secreta",
  "POST /painel/tarefas/chave": "chave secreta",
  "POST /painel/tarefas/chave/:id/trocar": "chave secreta",
  "POST /painel/tarefas/desligar": "chave secreta",
  // Endereços secretos: a agenda do celular e o relatório ao proprietário.
  "POST /painel/agenda/assinatura": "endereço secreto",
  "POST /painel/agenda/assinatura/trocar": "endereço secreto",
  "POST /painel/agenda/assinatura/desligar": "endereço secreto",
  "POST /painel/imoveis/:id/proprietario/relatorio": "endereço secreto",
  "POST /painel/imoveis/:id/proprietario/relatorio/revogar": "endereço secreto",
  // Seleções por link (#493): endereço secreto com texto livre numa página pública.
  "POST /painel/selecoes": "endereço secreto",
  "POST /painel/selecoes/:selectionId": "endereço secreto",
  "POST /painel/selecoes/:selectionId/imoveis": "endereço secreto",
  "POST /painel/selecoes/:selectionId/imoveis/:propertyId/subir": "endereço secreto",
  "POST /painel/selecoes/:selectionId/imoveis/:propertyId/descer": "endereço secreto",
  "POST /painel/selecoes/:selectionId/imoveis/:propertyId/remover": "endereço secreto",
  "POST /painel/selecoes/:selectionId/renovar": "endereço secreto",
  "POST /painel/selecoes/:selectionId/link": "endereço secreto",
  "POST /painel/selecoes/:selectionId/encerrar": "endereço secreto",
  "POST /painel/selecoes/:selectionId/excluir": "endereço secreto",
  // Formulários do site público: dados pessoais reais ficariam visíveis a todos.
  "POST /imoveis/:id/pedido": "formulário público",
  "POST /anuncie-seu-imovel": "formulário público",
  "POST /anuncie-seu-imovel/municipios": "formulário público",
  "POST /alertas": "formulário público",
  "POST /alertas/confirmar": "formulário público",
  "POST /alertas/cancelar": "formulário público",
  "POST /privacidade/apagar": "formulário público",
  // Instalação.
  "POST /instalar": "instalação",
  "POST /instalar/retomar": "instalação",
  "POST /instalar/email": "instalação",
  "POST /instalar/estatisticas": "instalação",
  "POST *": "rota inexistente",
};

/**
 * Leituras fechadas: geram arquivo, mostram segredo ou acessam serviço externo.
 * As telas de configuração abrem; estas, não.
 */
export const DEMO_CLOSED_READS: readonly string[] = [
  "/painel/dados/exportar",
  // Gera as chaves de envio dos avisos no celular (#234).
  "/painel/avisos-no-celular",
  "/painel/avisos-no-celular/",
  // Busca o documento do cliente no endereço que o marketplace informa (#323).
  "/oauth/authorize",
];

const allowed = new Set(DEMO_ALLOWED_WRITES);

const isRead = (method: string) => method === "GET" || method === "HEAD";

/** A gravação da rota é liberada na demonstração. */
export function demoWriteAllowed(method: string, route: string): boolean {
  return allowed.has(`${method} ${route}`);
}

/** Chave usada nas listas acima. */
export function demoRouteKey(method: string | string[], route: string): string[] {
  const methods = Array.isArray(method) ? method : [method];
  return methods.filter((item) => !isRead(item)).map((item) => `${item} ${route}`);
}
